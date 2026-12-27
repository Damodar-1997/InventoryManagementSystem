using Inventory.API.Infrastructure;
using Inventory.API.Security;
using Inventory.Application.Sync;
using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using Microsoft.AspNetCore.Mvc;

namespace Inventory.API.Endpoints;

/// <summary>
/// Offline billing on the mobile app (Phase 9 part B, docs/design/05): phone registration with its own bill series,
/// the incremental download, the upload of offline work, its status, the Sync problems screen, the phones list and
/// the offline settings. The upload needs only the mobile app (not Offline Billing), so work made before the feature
/// was switched off still reaches the server and is decided there, never lost on the phone.
/// </summary>
internal static class SyncEndpoints
{
    public static RouteGroupBuilder MapSyncEndpoints(this RouteGroupBuilder api)
    {
        var sync = api.MapGroup("/sync").WithTags("Offline sync").RequireFeature(FeatureCodes.MobileApp);

        sync.MapPost("/devices", async (RegisterDeviceRequest body, IDeviceService service, CancellationToken ct) => (await service.RegisterAsync(body, ct)).ToHttp())
            .RequireFeature(FeatureCodes.OfflineBilling)
            .RequirePermission(PermissionCodes.SalesOfflineCreate)
            .WithSummary("Register this phone for offline billing: its device id and own bill series (M01/26-27/…). The same installation gets the same device back.");

        sync.MapGet("/pull", async ([AsParameters] SyncPullQuery query, ISyncPullService service, CancellationToken ct) => (await service.PullAsync(query, ct)).ToHttp())
            .RequireFeature(FeatureCodes.OfflineBilling)
            .RequirePermission(PermissionCodes.SalesOfflineCreate)
            .WithSummary("Products, stock and customers changed since the cursor (empty: everything), page by page, with the billing setup.");

        sync.MapPost("/push", async (SyncPushRequest body, ISyncPushService service, CancellationToken ct) => (await service.PushAsync(body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.MobileUse)
            .WithSummary("Offline work (new customers, bills, payments) in the phone's order. Each is applied, a duplicate, a conflict for a manager, or rejected.");

        sync.MapPost("/status", async (SyncStatusRequest body, ISyncPushService service, CancellationToken ct) => (await service.StatusAsync(body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.MobileUse)
            .WithSummary("The current state of operations the phone pushed before (a manager may have decided a conflict).");

        sync.MapGet("/settings", async (IDeviceService service, CancellationToken ct) => TypedResults.Ok(await service.GetSettingsAsync(ct)))
            .RequireFeature(FeatureCodes.OfflineBilling)
            .RequirePermission(PermissionCodes.SettingsManage);

        sync.MapPut("/settings", async (OfflineSettings body, IDeviceService service, CancellationToken ct) => (await service.UpdateSettingsAsync(body, ct)).ToHttp())
            .RequireFeature(FeatureCodes.OfflineBilling)
            .RequirePermission(PermissionCodes.SettingsManage)
            .WithSummary("Whether offline sales may take stock below zero, and how long a phone may be unlocked with its PIN without signing in online.");

        var conflicts = sync.MapGroup("/conflicts").RequirePermission(PermissionCodes.SyncConflictsResolve);
        conflicts.MapGet("/", async ([AsParameters] SyncConflictQuery query, ISyncConflictService service, CancellationToken ct) =>
                TypedResults.Ok(await service.ListAsync(query, ct)))
            .WithSummary("Offline work held for a decision (status=open, the default), or decided (resolved), rejected, or all.");
        conflicts.MapGet("/{id:guid}", async (Guid id, ISyncConflictService service, CancellationToken ct) => (await service.GetAsync(id, ct)).ToHttp());
        conflicts.MapPost("/{id:guid}/accept", async (Guid id, [FromBody] ResolveConflictRequest body, ISyncConflictService service, CancellationToken ct) =>
                (await service.AcceptAsync(id, body, ct)).ToHttp())
            .WithSummary("Post it anyway with the manager's override: stock below zero, over the credit limit, the phone's price, or the next online number.");
        conflicts.MapPost("/{id:guid}/reject", async (Guid id, [FromBody] ResolveConflictRequest body, ISyncConflictService service, CancellationToken ct) =>
                (await service.RejectAsync(id, body, ct)).ToHttp())
            .WithSummary("Refuse it: nothing is posted. The notes are shown on the phone.");

        var devices = api.MapGroup("/devices").WithTags("Offline sync").RequireFeature(FeatureCodes.MobileApp).RequirePermission(PermissionCodes.DevicesManage);
        devices.MapGet("/", async ([AsParameters] DeviceListQuery query, IDeviceService service, CancellationToken ct) => TypedResults.Ok(await service.ListAsync(query, ct)))
            .WithSummary("Phones registered for offline billing (status=active, the default, revoked or all).");
        devices.MapPost("/{id:guid}/revoke", async (Guid id, IDeviceService service, CancellationToken ct) => (await service.RevokeAsync(id, ct)).ToHttp())
            .WithSummary("Switch a phone off for offline billing (a lost phone, say). Work it made before stays; later work is refused.");

        return api;
    }
}
