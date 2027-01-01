using Inventory.Application.Abstractions;
using Inventory.Application.Tenancy;
using Inventory.Domain.Catalog;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Catalog;

/// <summary>
/// The starting units and categories of a business type (ADR 0032): the type's extra units where missing, and its
/// categories only when the business has no category yet. Only adds; the owner renames or switches off the rest.
/// </summary>
internal sealed class BusinessStarter(InventoryDbContext db, ITenantContext context, IClock clock) : IBusinessStarter
{
    public async Task ApplyAsync(Guid tenantId, string businessType, CancellationToken cancellationToken)
    {
        var starter = BusinessTypes.StarterOf(businessType);
        if (starter.Units.Count == 0 && starter.Categories.Count == 0)
        {
            return;
        }

        using (context.BeginTenantScope(tenantId))
        {
            var now = clock.UtcNow;
            var codes = await db.Units.Select(u => u.Code).ToListAsync(cancellationToken).ConfigureAwait(false);
            // Units added in this request but not saved yet count too.
            codes.AddRange(db.Units.Local.Select(u => u.Code));
            foreach (var unit in starter.Units.Where(u => !codes.Contains(u.Code)))
            {
                db.Units.Add(UnitOfMeasure.CreateSystem(tenantId, unit, now));
            }

            var hasCategories = await db.Categories.AnyAsync(cancellationToken).ConfigureAwait(false) || db.Categories.Local.Count > 0;
            if (!hasCategories)
            {
                foreach (var name in starter.Categories)
                {
                    db.Categories.Add(Category.Create(name, parent: null, now));
                }
            }

            // Saved inside the business's scope, so the rows get its tenant id.
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }
    }
}

/// <summary>A new business gets its type's starting units and categories, after the usual units.</summary>
internal sealed class BusinessStarterProvisioningStep(InventoryDbContext db, IBusinessStarter starter) : ITenantProvisioningStep
{
    public int Order => 20;

    public async Task ProvisionAsync(Guid tenantId, CancellationToken cancellationToken)
    {
        var type = await db.TenantSet.Where(t => t.Id == tenantId).Select(t => t.BusinessType).FirstAsync(cancellationToken).ConfigureAwait(false);
        await starter.ApplyAsync(tenantId, type, cancellationToken).ConfigureAwait(false);
    }
}
