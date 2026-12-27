using System.Globalization;
using Inventory.Application.Abstractions;
using Inventory.Application.Sync;
using Inventory.Domain.Documents;
using Inventory.Domain.Sync;
using Inventory.Infrastructure.Notifications;
using Inventory.Infrastructure.Persistence;
using Inventory.Infrastructure.Stock;
using Inventory.Shared;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Sync;

/// <summary>Offline settings in platform.tenant_settings (JSON).</summary>
internal sealed class OfflineSettingsStore(TenantJsonSettings settings)
{
    public const string Key = "sync.offline";

    public Task<OfflineSettings> GetAsync(CancellationToken ct) => settings.GetAsync(Key, OfflineSettings.Defaults, ct);

    public Task SetAsync(OfflineSettings value, CancellationToken ct) => settings.SetAsync(Key, value, ct);
}

/// <summary>
/// Phones registered for offline billing (docs/design/05 §3). Registering the same installation again returns its
/// device and series; a new installation gets the next series code (M01, M02 …), so offline bill numbers never repeat.
/// </summary>
internal sealed class DeviceService(
    InventoryDbContext db,
    DocumentNumbers numbers,
    TenantTime time,
    OfflineSettingsStore settingsStore,
    IAuditTrail audit,
    ITenantContext context,
    IClock clock) : IDeviceService
{
    public async Task<Result<DeviceRegistration>> RegisterAsync(RegisterDeviceRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var errors = new FieldErrors();
        var uid = request.DeviceUid?.Trim();
        errors.AddIf(string.IsNullOrEmpty(uid) || uid.Length > Device.UidMaxLength, "deviceUid", "The app must send its installation id.");
        var name = string.IsNullOrWhiteSpace(request.Name) ? "Phone" : request.Name.Trim();
        errors.AddIf(name.Length > Device.NameMaxLength, "name", $"Use at most {Device.NameMaxLength} characters.");
        var platform = request.Platform?.Trim().ToLowerInvariant();
        errors.AddIf(platform is null || !DevicePlatforms.All.Contains(platform), "platform", "Send android or ios.");
        var appVersion = string.IsNullOrWhiteSpace(request.AppVersion) ? null : request.AppVersion.Trim();
        errors.AddIf(appVersion?.Length > Device.AppVersionMaxLength, "appVersion", $"Use at most {Device.AppVersionMaxLength} characters.");
        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        var userId = context.UserId ?? throw new InvalidOperationException("Registering a device needs the signed-in user.");
        Device? device = null;
        for (var attempt = 0; device is null; attempt++)
        {
            var now = clock.UtcNow;
            var existing = await db.Devices.FirstOrDefaultAsync(d => d.DeviceUid == uid, cancellationToken).ConfigureAwait(false);
            if (existing is not null)
            {
                if (existing.IsRevoked)
                {
                    return Error.Forbidden(ErrorCodes.DeviceRevoked,
                        "This phone was switched off for offline billing by your Owner. Ask them about it.");
                }

                existing.Seen(userId, name, appVersion, now);
                await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
                device = existing;
                break;
            }

            var codes = await db.Devices.AsNoTracking().Select(d => d.SeriesCode).ToListAsync(cancellationToken).ConfigureAwait(false);
            var highest = codes.Select(c => int.TryParse(c.AsSpan(1), NumberStyles.None, CultureInfo.InvariantCulture, out var n) ? n : 0).DefaultIfEmpty(0).Max();
            var created = Device.Register(userId, uid!, name, platform!, appVersion, Device.SeriesCodeFor(highest + 1), now);
            db.Devices.Add(created);
            audit.Record(AuditActions.DeviceRegistered, "device", created.Id, newValues: new { created.Name, created.Platform, created.SeriesCode });
            try
            {
                await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
                device = created;
            }
            catch (DbUpdateException ex) when (attempt < 3 && (ex.IsUniqueViolation("ux_devices_series") || ex.IsUniqueViolation("ux_devices_uid")))
            {
                // Two phones registered at the same moment: try again with the next free code.
                db.ChangeTracker.Clear();
            }
        }

        var fiscalYear = FiscalYears.Of(await time.TodayAsync(cancellationToken).ConfigureAwait(false));
        var next = await numbers.DeviceNextAsync(device.Id, fiscalYear, cancellationToken).ConfigureAwait(false);
        var settings = await settingsStore.GetAsync(cancellationToken).ConfigureAwait(false);
        return new DeviceRegistration(device.Id, device.SeriesCode, fiscalYear, DocumentNumbers.DevicePrefix(device.SeriesCode, fiscalYear), next, settings);
    }

    public async Task<PagedResult<DeviceListItem>> ListAsync(DeviceListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var page = new PageRequest(query.Page, query.PageSize);
        var devices = db.Devices.AsNoTracking();
        devices = query.Status?.Trim().ToLowerInvariant() switch
        {
            "revoked" => devices.Where(d => d.RevokedAt != null),
            "all" => devices,
            _ => devices.Where(d => d.RevokedAt == null),
        };

        var total = await devices.LongCountAsync(cancellationToken).ConfigureAwait(false);
        var rows = await devices.OrderByDescending(d => d.LastSyncAt ?? d.CreatedAt).ThenBy(d => d.Id).Skip(page.Skip).Take(page.PageSize)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var items = await DescribeAsync(rows, cancellationToken).ConfigureAwait(false);
        return new PagedResult<DeviceListItem>(items, page.Page, page.PageSize, total);
    }

    public async Task<Result<DeviceListItem>> RevokeAsync(Guid id, CancellationToken cancellationToken)
    {
        var device = await db.Devices.FirstOrDefaultAsync(d => d.Id == id, cancellationToken).ConfigureAwait(false);
        if (device is null)
        {
            return Error.NotFound("The phone");
        }

        if (!device.IsRevoked)
        {
            device.Revoke(context.UserId, clock.UtcNow);
            audit.Record(AuditActions.DeviceRevoked, "device", device.Id, newValues: new { device.Name, device.SeriesCode });
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }

        return (await DescribeAsync([device], cancellationToken).ConfigureAwait(false))[0];
    }

    public Task<OfflineSettings> GetSettingsAsync(CancellationToken cancellationToken) => settingsStore.GetAsync(cancellationToken);

    public async Task<Result<OfflineSettings>> UpdateSettingsAsync(OfflineSettings settings, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(settings);
        if (settings.GraceHours is < OfflineSettings.MinGraceHours or > OfflineSettings.MaxGraceHours)
        {
            return FieldErrors.For("graceHours", $"Enter {OfflineSettings.MinGraceHours} to {OfflineSettings.MaxGraceHours} hours.");
        }

        var before = await settingsStore.GetAsync(cancellationToken).ConfigureAwait(false);
        await settingsStore.SetAsync(settings, cancellationToken).ConfigureAwait(false);
        audit.Record(AuditActions.OfflineSettingsUpdated, "tenant_setting", null, before, settings);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return settings;
    }

    private async Task<List<DeviceListItem>> DescribeAsync(List<Device> rows, CancellationToken ct)
    {
        var ids = rows.Select(d => d.Id).ToList();
        var userIds = rows.Select(d => d.UserId).Concat(rows.Where(d => d.LastUserId != null).Select(d => d.LastUserId!.Value)).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName, ct).ConfigureAwait(false);
        var conflicts = await db.SyncOperations.AsNoTracking().Where(o => ids.Contains(o.DeviceId) && o.Status == SyncStatuses.Conflict)
            .GroupBy(o => o.DeviceId).Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Count, ct).ConfigureAwait(false);
        var bills = await db.SalesInvoices.AsNoTracking().Where(i => i.DeviceId != null && ids.Contains(i.DeviceId.Value))
            .GroupBy(i => i.DeviceId!.Value).Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Count, ct).ConfigureAwait(false);
        return rows.Select(d => new DeviceListItem(
            d.Id, d.Name, d.Platform, d.AppVersion, d.SeriesCode, names.GetValueOrDefault(d.UserId) ?? "—",
            d.LastUserId is { } last ? names.GetValueOrDefault(last) : null, d.LastSyncAt, d.CreatedAt, d.RevokedAt,
            conflicts.GetValueOrDefault(d.Id), bills.GetValueOrDefault(d.Id))).ToList();
    }
}
