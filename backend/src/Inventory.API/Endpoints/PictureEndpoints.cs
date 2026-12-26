using Inventory.API.Infrastructure;
using Inventory.API.Security;
using Inventory.Application.Abstractions;
using Inventory.Application.Catalog;
using Inventory.Application.Files;
using Inventory.Domain.Authorization;
using Inventory.Shared.Results;
using Microsoft.AspNetCore.Mvc;

namespace Inventory.API.Endpoints;

/// <summary>
/// Business logos and user profile pictures (JPEG, PNG or WebP, up to 2 MB). The business is always the signed-in
/// user's own, except on the Super Admin's platform routes; it is never taken from the request body.
/// </summary>
internal static class PictureEndpoints
{
    private const int MaxBytes = 2 * 1024 * 1024;
    private const string TooLarge = "The image is larger than 2 MB.";

    public static RouteGroupBuilder MapPictureEndpoints(this RouteGroupBuilder api)
    {
        // Everyone signed in to a business sees its logo, and sees and changes their own picture (sidebar, My account).
        var me = api.MapGroup("/me").WithTags("Me").ForAnyAuthenticatedUser();
        me.MapGet("/logo", async (ITenantContext context, IPictureService service, CancellationToken ct) =>
                context.TenantId is { } tenantId ? File(await service.GetTenantLogoAsync(tenantId, ct)) : ResultHttp.Problem(Error.NotFound("Logo")))
            .WithSummary("The signed-in user's business logo.");
        me.MapGet("/photo", async (ITenantContext context, IPictureService service, CancellationToken ct) =>
                context.UserId is { } userId ? File(await service.GetUserPhotoAsync(userId, ct)) : ResultHttp.Problem(Error.NotFound("Profile picture")))
            .WithSummary("The signed-in user's own profile picture.");
        me.MapPut("/photo", async (IFormFile file, ITenantContext context, IPictureService service, CancellationToken ct) =>
                context.UserId is { } userId
                    ? await UploadAsync(file, upload => service.SetUserPhotoAsync(userId, upload, ct), ct)
                    : ResultHttp.Problem(Error.NotFound("User")))
            .DisableAntiforgery()
            .WithMetadata(new RequestSizeLimitAttribute(MaxBytes + (64 * 1024)))
            .WithSummary("Change your own profile picture (My account). Always the signed-in user, never one named in the request.");
        me.MapDelete("/photo", async (ITenantContext context, IPictureService service, CancellationToken ct) =>
                context.UserId is { } userId ? (await service.RemoveUserPhotoAsync(userId, ct)).ToHttp() : ResultHttp.Problem(Error.NotFound("User")))
            .WithSummary("Remove your own profile picture.");

        // The business's own logo (Business Settings).
        var settings = api.MapGroup("/settings/logo").WithTags("Settings").AlwaysOn();
        settings.MapPut("/", async (IFormFile file, ITenantContext context, IPictureService service, CancellationToken ct) =>
                await UploadAsync(file, upload => service.SetTenantLogoAsync(context.TenantId!.Value, upload, ct), ct))
            .DisableAntiforgery()
            .WithMetadata(new RequestSizeLimitAttribute(MaxBytes + (64 * 1024)))
            .RequirePermission(PermissionCodes.SettingsManage)
            .WithSummary("Upload the business logo. Replaces the previous one.");
        settings.MapDelete("/", async (ITenantContext context, IPictureService service, CancellationToken ct) =>
                (await service.RemoveTenantLogoAsync(context.TenantId!.Value, ct)).ToHttp())
            .RequirePermission(PermissionCodes.SettingsManage);

        // Users' profile pictures (User Management).
        var users = api.MapGroup("/users").WithTags("Users").AlwaysOn();
        users.MapGet("/{userId:guid}/photo", async (Guid userId, IPictureService service, CancellationToken ct) =>
                File(await service.GetUserPhotoAsync(userId, ct)))
            .RequirePermission(PermissionCodes.UsersView);
        users.MapPut("/{userId:guid}/photo", async (Guid userId, IFormFile file, IPictureService service, CancellationToken ct) =>
                await UploadAsync(file, upload => service.SetUserPhotoAsync(userId, upload, ct), ct))
            .DisableAntiforgery()
            .WithMetadata(new RequestSizeLimitAttribute(MaxBytes + (64 * 1024)))
            .RequirePermission(PermissionCodes.UsersManage)
            .WithSummary("Upload a user's profile picture. Replaces the previous one.");
        users.MapDelete("/{userId:guid}/photo", async (Guid userId, IPictureService service, CancellationToken ct) =>
                (await service.RemoveUserPhotoAsync(userId, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UsersManage);

        // Super Admin: any business's logo (when creating a business and on its profile).
        var platform = api.MapGroup("/platform/tenants/{tenantId:guid}/logo").WithTags("Platform").PlatformOnly().WithSystemScope();
        platform.MapGet("/", async (Guid tenantId, IPictureService service, CancellationToken ct) =>
                File(await service.GetTenantLogoAsync(tenantId, ct)))
            .RequirePermission(PermissionCodes.PlatformTenantsView);
        platform.MapPut("/", async (Guid tenantId, IFormFile file, IPictureService service, CancellationToken ct) =>
                await UploadAsync(file, upload => service.SetTenantLogoAsync(tenantId, upload, ct), ct))
            .DisableAntiforgery()
            .WithMetadata(new RequestSizeLimitAttribute(MaxBytes + (64 * 1024)))
            .RequirePermission(PermissionCodes.PlatformTenantsManage);
        platform.MapDelete("/", async (Guid tenantId, IPictureService service, CancellationToken ct) =>
                (await service.RemoveTenantLogoAsync(tenantId, ct)).ToHttp())
            .RequirePermission(PermissionCodes.PlatformTenantsManage);

        return api;
    }

    private static async Task<IResult> UploadAsync(IFormFile file, Func<UploadedFile, Task<Result<PictureView>>> save, CancellationToken ct)
    {
        var upload = await CatalogEndpoints.ReadAsync(file, MaxBytes, TooLarge, ct);
        return upload.IsSuccess ? (await save(upload.Value)).ToHttp() : ResultHttp.Problem(upload.Error!);
    }

    private static IResult File(Result<FileDownload> result) =>
        result.IsSuccess
            ? Results.File(result.Value.Content, result.Value.ContentType, enableRangeProcessing: false)
            : ResultHttp.Problem(result.Error!);
}
