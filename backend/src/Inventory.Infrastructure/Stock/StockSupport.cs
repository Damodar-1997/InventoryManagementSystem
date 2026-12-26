using System.Globalization;
using Inventory.Application.Abstractions;
using Inventory.Domain.Authorization;
using Inventory.Domain.Documents;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Stock;

/// <summary>A warehouse the current user may work in.</summary>
internal sealed record AccessibleWarehouse(Guid Id, string Code, string Name, Guid BranchId, string BranchName, bool IsDefault);

/// <summary>Roles that work in every branch; other users only in the branches assigned to them (identity.user_branches).</summary>
internal static class BranchAccessRules
{
    public static readonly string[] AllBranchRoles = [SystemRoles.TenantAdmin, SystemRoles.Manager];
}

/// <summary>
/// Which warehouses the current user may see and move stock in: active warehouses of active branches, limited to the
/// user's assigned branches unless a role covers all branches. Checked on the server for every stock operation.
/// </summary>
internal sealed class WarehouseAccess(InventoryDbContext db, ITenantContext context)
{
    private IReadOnlyList<AccessibleWarehouse>? _cache;

    public async Task<IReadOnlyList<AccessibleWarehouse>> ListAsync(CancellationToken ct)
    {
        if (_cache is not null)
        {
            return _cache;
        }

        var userId = context.UserId;
        var roleCodes = await db.UserRoles.Where(ur => ur.UserId == userId)
            .Join(db.Roles, ur => ur.RoleId, r => r.Id, (_, r) => r.Code)
            .ToListAsync(ct).ConfigureAwait(false);
        var branches = db.BranchSet.AsNoTracking().Where(b => b.IsActive);
        if (!roleCodes.Any(BranchAccessRules.AllBranchRoles.Contains))
        {
            var assigned = db.UserBranches.Where(ub => ub.UserId == userId).Select(ub => ub.BranchId);
            branches = branches.Where(b => assigned.Contains(b.Id));
        }

        _cache = await db.WarehouseSet.AsNoTracking().Where(w => w.IsActive)
            .Join(branches, w => w.BranchId, b => b.Id, (w, b) => new { w, b })
            .OrderByDescending(x => x.b.IsDefault).ThenBy(x => x.b.Name).ThenByDescending(x => x.w.IsDefault).ThenBy(x => x.w.Name)
            .Select(x => new AccessibleWarehouse(x.w.Id, x.w.Code, x.w.Name, x.b.Id, x.b.Name, x.w.IsDefault && x.b.IsDefault))
            .ToListAsync(ct).ConfigureAwait(false);
        return _cache;
    }

    /// <summary>The accessible warehouse with this id, or null (unknown, inactive, another branch or another tenant).</summary>
    public async Task<AccessibleWarehouse?> FindAsync(Guid id, CancellationToken ct) =>
        (await ListAsync(ct).ConfigureAwait(false)).FirstOrDefault(w => w.Id == id);

    /// <summary>The ids to filter by: one accessible warehouse, or all of them when <paramref name="warehouseId"/> is null.</summary>
    public async Task<IReadOnlyList<Guid>?> ScopeAsync(Guid? warehouseId, CancellationToken ct)
    {
        var all = await ListAsync(ct).ConfigureAwait(false);
        if (warehouseId is not { } id)
        {
            return all.Select(w => w.Id).ToList();
        }

        return all.Any(w => w.Id == id) ? [id] : null;
    }
}

/// <summary>The business's calendar: today and day boundaries in its time zone (platform.tenants.time_zone).</summary>
internal sealed class TenantTime(InventoryDbContext db, ITenantContext context, IClock clock)
{
    private TimeZoneInfo? _zone;

    public async Task<DateOnly> TodayAsync(CancellationToken ct)
    {
        var zone = await ZoneAsync(ct).ConfigureAwait(false);
        return DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(clock.UtcNow, zone).DateTime);
    }

    /// <summary>The instant the business's day <paramref name="date"/> starts.</summary>
    public async Task<DateTimeOffset> StartOfDayAsync(DateOnly date, CancellationToken ct)
    {
        var zone = await ZoneAsync(ct).ConfigureAwait(false);
        var local = date.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        return new DateTimeOffset(local, zone.GetUtcOffset(local)).ToUniversalTime();
    }

    /// <summary>The business's local date and time now.</summary>
    public async Task<DateTime> LocalNowAsync(CancellationToken ct)
    {
        var zone = await ZoneAsync(ct).ConfigureAwait(false);
        return TimeZoneInfo.ConvertTime(clock.UtcNow, zone).DateTime;
    }

    /// <summary>The business's time zone (UTC when it names none this server knows).</summary>
    public async Task<TimeZoneInfo> ZoneAsync(CancellationToken ct)
    {
        if (_zone is not null)
        {
            return _zone;
        }

        var tenantId = context.TenantId;
        var id = await db.TenantSet.AsNoTracking().Where(t => t.Id == tenantId).Select(t => t.TimeZone).FirstOrDefaultAsync(ct).ConfigureAwait(false);
        _zone = id is not null && TimeZoneInfo.TryFindSystemTimeZoneById(id, out var zone) ? zone : TimeZoneInfo.Utc;
        return _zone;
    }
}

/// <summary>
/// Gap-free document numbers from sys.document_sequences, e.g. <c>ADJ/26-27/0001</c>. The row stays locked until
/// the caller's transaction ends, so a rolled-back document gives its number back.
/// </summary>
internal sealed class DocumentNumbers(InventoryDbContext db, ITenantContext context, IClock clock)
{
    public async Task<string> NextAsync(string documentType, string code, DateOnly date, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Document numbers are taken inside the posting transaction.");
        }

        var tenantId = context.TenantId ?? throw new InvalidOperationException("Document numbers need a tenant context.");
        var fiscalYear = FiscalYears.Of(date);
        var prefix = $"{code}/{FiscalYears.Label(fiscalYear)}/";
        const short padding = 4;
        var id = Ids.New(clock.UtcNow);

        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO sys.document_sequences (id, tenant_id, document_type, fiscal_year, prefix, next_number, padding)
            VALUES ({id}, {tenantId}, {documentType}, {fiscalYear}, {prefix}, 1, {padding})
            ON CONFLICT DO NOTHING
            """, ct).ConfigureAwait(false);

        var taken = await db.Database.SqlQuery<long>($"""
            UPDATE sys.document_sequences SET next_number = next_number + 1
            WHERE tenant_id = {tenantId} AND branch_id IS NULL AND device_id IS NULL
              AND document_type = {documentType} AND fiscal_year = {fiscalYear}
            RETURNING next_number - 1 AS "Value"
            """).ToListAsync(ct).ConfigureAwait(false);

        return prefix + taken[0].ToString(new string('0', padding), CultureInfo.InvariantCulture);
    }
}

/// <summary>Inventory settings in platform.tenant_settings (JSON values).</summary>
internal sealed class InventorySettingsStore(InventoryDbContext db, ITenantContext context, IClock clock)
{
    public const string AllowNegativeStockKey = "inventory.allow_negative_stock";

    public async Task<bool> AllowNegativeStockAsync(CancellationToken ct)
    {
        var tenantId = context.TenantId;
        var value = await db.TenantSettingSet.AsNoTracking().Where(s => s.TenantId == tenantId && s.Key == AllowNegativeStockKey)
            .Select(s => s.Value).FirstOrDefaultAsync(ct).ConfigureAwait(false);
        return string.Equals(value?.Trim(), "true", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>Adds or changes the setting (saved by the caller). Returns the previous value.</summary>
    public async Task<bool> SetAllowNegativeStockAsync(bool allow, CancellationToken ct)
    {
        var tenantId = context.TenantId ?? throw new InvalidOperationException("Settings need a tenant context.");
        var row = await db.TenantSettingSet.FirstOrDefaultAsync(s => s.TenantId == tenantId && s.Key == AllowNegativeStockKey, ct).ConfigureAwait(false);
        var json = allow ? "true" : "false";
        if (row is null)
        {
            db.TenantSettingSet.Add(TenantSetting.Create(tenantId, AllowNegativeStockKey, json, context.UserId, clock.UtcNow));
            return false;
        }

        var previous = string.Equals(row.Value.Trim(), "true", StringComparison.OrdinalIgnoreCase);
        row.Update(json, context.UserId, clock.UtcNow);
        return previous;
    }
}
