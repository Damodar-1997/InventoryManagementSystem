using Inventory.Application.Abstractions;
using Inventory.Application.Tenancy;
using Inventory.Domain.Catalog;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Inventory.Infrastructure.Catalog;

/// <summary>Gives a new tenant the default units (pieces, boxes, kg, …) inside the tenant-creation transaction.</summary>
internal sealed class DefaultUnitsProvisioningStep(InventoryDbContext db, IClock clock) : ITenantProvisioningStep
{
    public int Order => 10;

    public async Task ProvisionAsync(Guid tenantId, CancellationToken cancellationToken)
    {
        var existing = await db.Units.Select(u => u.Code).ToListAsync(cancellationToken).ConfigureAwait(false);
        var now = clock.UtcNow;
        foreach (var unit in DefaultUnits.All.Where(u => !existing.Contains(u.Code)))
        {
            db.Units.Add(UnitOfMeasure.CreateSystem(tenantId, unit, now));
        }
    }
}

/// <summary>
/// At startup, gives tenants created before units existed (Phase 1) their default units. Idempotent: a tenant that
/// already has any unit is left alone.
/// </summary>
internal sealed partial class DefaultUnitsBackfill(
    InventoryDbContext db,
    ITenantContext context,
    DefaultUnitsProvisioningStep step,
    ILogger<DefaultUnitsBackfill> logger) : IStartupSeeder
{
    public async Task SeedAsync(CancellationToken cancellationToken)
    {
        var tenantIds = await db.TenantSet.Select(t => t.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        foreach (var tenantId in tenantIds)
        {
            using (context.BeginTenantScope(tenantId))
            {
                if (await db.Units.AnyAsync(cancellationToken).ConfigureAwait(false))
                {
                    continue;
                }

                await step.ProvisionAsync(tenantId, cancellationToken).ConfigureAwait(false);
                await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
                LogUnitsAdded(tenantId);
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Added default units for tenant {TenantId}")]
    private partial void LogUnitsAdded(Guid tenantId);
}
