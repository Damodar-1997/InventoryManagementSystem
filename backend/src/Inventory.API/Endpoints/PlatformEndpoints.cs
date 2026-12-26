using Inventory.API.Infrastructure;
using Inventory.API.Security;
using Inventory.Application.Abstractions;
using Inventory.Application.Administration;
using Inventory.Application.Audit;
using Inventory.Application.Features;
using Inventory.Application.Tenancy;
using Inventory.Domain.Authorization;
using Inventory.Shared.Paging;
using Microsoft.AspNetCore.Mvc;

namespace Inventory.API.Endpoints;

/// <summary>
/// /api/v1/platform (Super Admin). The target tenant is always a route parameter, never a claim of the caller; actions
/// are audited with acting_as = super_admin. Tenant users get 403 here whatever their tenant permissions (test #3).
/// </summary>
internal static class PlatformEndpoints
{
    public sealed record ApplyPlanBody(string PlanCode, string? Remarks);

    public static RouteGroupBuilder MapPlatformEndpoints(this RouteGroupBuilder api)
    {
        var platform = api.MapGroup("/platform").WithTags("Platform").PlatformOnly().WithSystemScope();

        platform.MapGet("/features", (IFeatureManagementService features) => TypedResults.Ok(features.GetCatalog()))
            .RequirePermission(PermissionCodes.PlatformTenantsView)
            .WithSummary("The feature catalogue with dependency groups.");

        platform.MapGet("/plans", async (IFeatureManagementService features, CancellationToken ct) => TypedResults.Ok(await features.ListPlansAsync(ct)))
            .RequirePermission(PermissionCodes.PlatformTenantsView);

        var tenants = platform.MapGroup("/tenants");

        tenants.MapGet("/", async ([AsParameters] TenantListQuery query, ITenantService service, CancellationToken ct) =>
                TypedResults.Ok(await service.ListAsync(query, ct)))
            .RequirePermission(PermissionCodes.PlatformTenantsView);

        tenants.MapPost("/", async (CreateTenantRequest body, ITenantService service, CancellationToken ct) =>
            {
                var result = await service.CreateAsync(body, ct);
                return result.IsSuccess ? Results.Created($"/api/v1/platform/tenants/{result.Value.Id}", result.Value) : ResultHttp.Problem(result.Error!);
            })
            .RequirePermission(PermissionCodes.PlatformTenantsManage)
            .WithSummary("Create an active tenant with its owner account (temporary password).");

        tenants.MapGet("/{tenantId:guid}", async (Guid tenantId, ITenantService service, CancellationToken ct) =>
                (await service.GetAsync(tenantId, ct)).ToHttp())
            .RequirePermission(PermissionCodes.PlatformTenantsView);

        tenants.MapPut("/{tenantId:guid}/profile", async (Guid tenantId, UpdateBusinessProfileRequest body, ITenantService service, CancellationToken ct) =>
                (await service.UpdateProfileAsync(tenantId, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.PlatformTenantsManage);

        tenants.MapPost("/{tenantId:guid}/status", async (Guid tenantId, ChangeTenantStatusRequest body, ITenantService service, CancellationToken ct) =>
                (await service.ChangeStatusAsync(tenantId, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.PlatformTenantsManage)
            .WithSummary("Approve, suspend, reactivate or deactivate a tenant. Data is never deleted.");

        tenants.MapGet("/{tenantId:guid}/features", async (Guid tenantId, IFeatureManagementService features, CancellationToken ct) =>
                (await features.GetTenantFeaturesAsync(tenantId, ct)).ToHttp())
            .RequirePermission(PermissionCodes.PlatformTenantsView);

        tenants.MapPut("/{tenantId:guid}/features/{featureCode}", async (Guid tenantId, string featureCode, FeatureChangeRequest body, IFeatureManagementService features, CancellationToken ct) =>
                (await features.ChangeAsync(tenantId, featureCode, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.PlatformFeaturesManage)
            .WithSummary("Switch a feature on or off. 422 lists missing requirements or dependents unless the cascade flags are set.");

        tenants.MapPost("/{tenantId:guid}/plan", async (Guid tenantId, ApplyPlanBody body, IFeatureManagementService features, CancellationToken ct) =>
                (await features.ApplyPlanAsync(tenantId, body.PlanCode, body.Remarks, ct)).ToHttp())
            .RequirePermission(PermissionCodes.PlatformFeaturesManage);

        tenants.MapGet("/{tenantId:guid}/features/history", async (Guid tenantId, string? featureCode, int? page, int? pageSize, IFeatureManagementService features, CancellationToken ct) =>
                (await features.GetHistoryAsync(tenantId, featureCode, new PageRequest(page, pageSize), ct)).ToHttp())
            .RequirePermission(PermissionCodes.PlatformTenantsView);

        tenants.MapGet("/{tenantId:guid}/users", async (Guid tenantId, [AsParameters] UserListQuery query, ITenantContext context, IUserAdminService users, CancellationToken ct) =>
            {
                using var scope = context.BeginTenantScope(tenantId);
                return TypedResults.Ok(await users.ListAsync(query, ct));
            })
            .RequirePermission(PermissionCodes.PlatformTenantsView);

        tenants.MapPost("/{tenantId:guid}/users/{userId:guid}/reset-password", async (Guid tenantId, Guid userId, ResetPasswordRequest body, ITenantContext context, IUserAdminService users, CancellationToken ct) =>
            {
                using var scope = context.BeginTenantScope(tenantId);
                return (await users.ResetPasswordAsync(userId, body, ct)).ToHttp();
            })
            .RequirePermission(PermissionCodes.PlatformUsersResetPassword)
            .WithSummary("Set a temporary password for a tenant user (typically the owner). Audited.");

        tenants.MapGet("/{tenantId:guid}/audit-logs", async (Guid tenantId, [AsParameters] AuditLogQuery query, IAuditQueryService audit, CancellationToken ct) =>
                TypedResults.Ok(await audit.ListPlatformAsync(tenantId, query, ct)))
            .RequirePermission(PermissionCodes.PlatformAuditView);

        platform.MapGet("/audit-logs", async ([AsParameters] AuditLogQuery query, IAuditQueryService audit, CancellationToken ct) =>
                TypedResults.Ok(await audit.ListPlatformAsync(null, query, ct)))
            .RequirePermission(PermissionCodes.PlatformAuditView);

        return api;
    }
}
