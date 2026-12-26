using System.Text.Json;
using Inventory.Application.Abstractions;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Notifications;

/// <summary>A JSON value in platform.tenant_settings for the current tenant; unreadable or missing values give the defaults.</summary>
internal sealed class TenantJsonSettings(InventoryDbContext db, ITenantContext context, IClock clock)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public async Task<T> GetAsync<T>(string key, T defaults, CancellationToken ct)
        where T : class
    {
        var tenantId = context.TenantId;
        var value = await db.TenantSettingSet.AsNoTracking().Where(s => s.TenantId == tenantId && s.Key == key)
            .Select(s => s.Value).FirstOrDefaultAsync(ct).ConfigureAwait(false);
        if (value is null)
        {
            return defaults;
        }

        try
        {
            return JsonSerializer.Deserialize<T>(value, Json) ?? defaults;
        }
        catch (JsonException)
        {
            return defaults;
        }
    }

    /// <summary>Adds or changes the value (saved by the caller).</summary>
    public async Task SetAsync<T>(string key, T value, CancellationToken ct)
    {
        var tenantId = context.TenantId ?? throw new InvalidOperationException("Settings need a tenant context.");
        var json = JsonSerializer.Serialize(value, Json);
        var row = await db.TenantSettingSet.FirstOrDefaultAsync(s => s.TenantId == tenantId && s.Key == key, ct).ConfigureAwait(false);
        if (row is null)
        {
            db.TenantSettingSet.Add(TenantSetting.Create(tenantId, key, json, context.UserId, clock.UtcNow));
        }
        else
        {
            row.Update(json, context.UserId, clock.UtcNow);
        }
    }
}
