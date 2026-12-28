using Inventory.API.Infrastructure;
using Inventory.API.Security;
using Inventory.Application.Administration;
using Inventory.Application.Audit;
using Inventory.Application.Identity;
using Inventory.Application.Tenancy;
using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using Inventory.Shared.Paging;
using Microsoft.AspNetCore.Mvc;

namespace Inventory.API.Endpoints;

/// <summary>Endpoints for signed-in business users: own context, users and roles, business settings, audit viewer.</summary>
internal static class TenantEndpoints
{
    public static RouteGroupBuilder MapTenantEndpoints(this RouteGroupBuilder api)
    {
        MapRegistration(api);
        MapMe(api);
        MapUsers(api);
        MapSettings(api);

        api.MapGet("/audit-logs", async ([AsParameters] AuditLogQuery query, IAuditQueryService audit, CancellationToken ct) =>
                TypedResults.Ok(await audit.ListOwnAsync(query, ct)))
            .WithTags("Audit")
            .RequireFeature(FeatureCodes.AuditLogs)
            .RequirePermission(PermissionCodes.AuditView)
            .WithSummary("The business's audit log, newest first.");
        return api;
    }

    private static void MapRegistration(RouteGroupBuilder api) =>
        api.MapPost("/registration", async (RegisterTenantRequest body, ITenantService tenants, CancellationToken ct) =>
            {
                var result = await tenants.RegisterAsync(body, ct);
                return result.IsSuccess ? Results.Accepted(value: result.Value) : ResultHttp.Problem(result.Error!);
            })
            .WithTags("Registration")
            .AllowAnonymous()
            .WithSystemScope()
            .RequireRateLimiting(AuthenticationSetup.AuthRateLimit)
            .WithSummary("Register a new business. It starts pending until a Super Admin approves it.");

    private static void MapMe(RouteGroupBuilder api)
    {
        var me = api.MapGroup("/me").WithTags("Me").ForAnyAuthenticatedUser();
        me.MapGet("/context", async (IMeService service, CancellationToken ct) => (await service.GetContextAsync(ct)).ToHttp())
            .WithSummary("The signed-in user, tenant, branches, enabled features and permissions, for menus and route guards.");
        me.MapPut("/language", async (LanguageBody body, IMeService service, CancellationToken ct) => (await service.SetLanguageAsync(body.Language, ct)).ToHttp())
            .WithSummary("Save the signed-in user's language for the screens: en, te (Telugu) or hi (Hindi).");
    }

    private sealed record LanguageBody(string? Language);

    private static void MapUsers(RouteGroupBuilder api)
    {
        var users = api.MapGroup("/users").WithTags("Users").AlwaysOn();

        users.MapGet("/", async ([AsParameters] UserListQuery query, IUserAdminService service, CancellationToken ct) =>
                TypedResults.Ok(await service.ListAsync(query, ct)))
            .RequirePermission(PermissionCodes.UsersView);

        users.MapGet("/{userId:guid}", async (Guid userId, IUserAdminService service, CancellationToken ct) =>
                (await service.GetAsync(userId, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UsersView);

        users.MapPost("/", async (CreateUserRequest body, IUserAdminService service, CancellationToken ct) =>
            {
                var result = await service.CreateAsync(body, ct);
                return result.IsSuccess ? Results.Created($"/api/v1/users/{result.Value.Id}", result.Value) : ResultHttp.Problem(result.Error!);
            })
            .RequirePermission(PermissionCodes.UsersManage);

        users.MapPut("/{userId:guid}", async (Guid userId, UpdateUserRequest body, IUserAdminService service, CancellationToken ct) =>
                (await service.UpdateAsync(userId, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UsersManage);

        users.MapPost("/{userId:guid}/activate", async (Guid userId, IUserAdminService service, CancellationToken ct) =>
                (await service.SetActiveAsync(userId, true, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UsersManage);

        users.MapPost("/{userId:guid}/deactivate", async (Guid userId, IUserAdminService service, CancellationToken ct) =>
                (await service.SetActiveAsync(userId, false, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UsersManage);

        users.MapPut("/{userId:guid}/roles", async (Guid userId, SetRolesRequest body, IUserAdminService service, CancellationToken ct) =>
                (await service.SetRolesAsync(userId, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UsersManage);

        users.MapPut("/{userId:guid}/permissions", async (Guid userId, SetOverridesRequest body, IUserAdminService service, CancellationToken ct) =>
                (await service.SetOverridesAsync(userId, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UsersManage);

        users.MapPut("/{userId:guid}/branches", async (Guid userId, SetBranchesRequest body, IUserAdminService service, CancellationToken ct) =>
                (await service.SetBranchesAsync(userId, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UsersManage);

        users.MapPost("/{userId:guid}/reset-password", async (Guid userId, ResetPasswordRequest body, IUserAdminService service, CancellationToken ct) =>
                (await service.ResetPasswordAsync(userId, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UsersManage)
            .WithSummary("Set a temporary password; the user must change it at next sign-in. Ends their sessions.");

        users.MapPost("/{userId:guid}/unlock", async (Guid userId, IUserAdminService service, CancellationToken ct) =>
                (await service.UnlockAsync(userId, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UsersManage);

        users.MapGet("/{userId:guid}/login-history", async (Guid userId, int? page, int? pageSize, IUserAdminService service, CancellationToken ct) =>
                (await service.GetLoginHistoryAsync(userId, new PageRequest(page, pageSize), ct)).ToHttp())
            .RequirePermission(PermissionCodes.UsersView);

        users.MapGet("/{userId:guid}/sessions", async (Guid userId, IAuthService auth, CancellationToken ct) =>
                (await auth.ListSessionsAsync(userId, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UsersManage);

        users.MapDelete("/{userId:guid}/sessions", async (Guid userId, IAuthService auth, CancellationToken ct) =>
                (await auth.RevokeAllSessionsAsync(userId, "revoked_by_admin", ct)).ToHttp())
            .RequirePermission(PermissionCodes.UsersManage)
            .WithSummary("Sign the user out everywhere.");

        api.MapGet("/roles", async (IUserAdminService service, CancellationToken ct) => TypedResults.Ok(await service.ListRolesAsync(ct)))
            .WithTags("Users").AlwaysOn().RequirePermission(PermissionCodes.UsersView);

        api.MapPost("/roles", async (SaveRoleRequest body, IUserAdminService service, CancellationToken ct) =>
            {
                var result = await service.CreateRoleAsync(body, ct);
                return result.IsSuccess ? Results.Created($"/api/v1/roles/{result.Value.Code}", result.Value) : ResultHttp.Problem(result.Error!);
            })
            .WithTags("Users").AlwaysOn().RequirePermission(PermissionCodes.UsersManage)
            .WithSummary("Create the business's own role from the permissions of features that are on.");

        api.MapPut("/roles/{roleCode}", async (string roleCode, SaveRoleRequest body, IUserAdminService service, CancellationToken ct) =>
                (await service.UpdateRoleAsync(roleCode, body, ct)).ToHttp())
            .WithTags("Users").AlwaysOn().RequirePermission(PermissionCodes.UsersManage)
            .WithSummary("Change the business's own role. Everyone with it gets the change. Built-in roles cannot be changed.");

        api.MapDelete("/roles/{roleCode}", async (string roleCode, IUserAdminService service, CancellationToken ct) =>
                (await service.DeleteRoleAsync(roleCode, ct)).ToHttp())
            .WithTags("Users").AlwaysOn().RequirePermission(PermissionCodes.UsersManage)
            .WithSummary("Delete the business's own role. Only when no user has it; it is kept for the audit log.");

        api.MapGet("/permissions", async (IUserAdminService service, CancellationToken ct) => TypedResults.Ok(await service.ListPermissionsAsync(ct)))
            .WithTags("Users").AlwaysOn().RequirePermission(PermissionCodes.UsersView);
    }

    private static void MapSettings(RouteGroupBuilder api)
    {
        var settings = api.MapGroup("/settings").WithTags("Settings");

        settings.MapGet("/business", async (ITenantService tenants, CancellationToken ct) => (await tenants.GetOwnProfileAsync(ct)).ToHttp())
            .AlwaysOn().RequirePermission(PermissionCodes.SettingsView);

        settings.MapPut("/business", async (UpdateBusinessProfileRequest body, ITenantService tenants, CancellationToken ct) =>
                (await tenants.UpdateOwnProfileAsync(body, ct)).ToHttp())
            .AlwaysOn().RequirePermission(PermissionCodes.SettingsManage);

        settings.MapPut("/gst", async (UpdateGstProfileRequest body, ITenantService tenants, CancellationToken ct) =>
                (await tenants.UpdateOwnGstProfileAsync(body, ct)).ToHttp())
            .RequireFeature(FeatureCodes.Gst).RequirePermission(PermissionCodes.GstSettingsManage)
            .WithSummary("Set GST registration (GSTIN, scheme, state).");
    }
}
