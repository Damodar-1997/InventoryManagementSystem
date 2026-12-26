using Inventory.Domain.Audit;
using Inventory.Domain.Features;
using Inventory.Domain.Tenancy;

namespace Inventory.Application.Abstractions;

/// <summary>
/// Data access port for use cases. Queries are composed with LINQ on the <see cref="IQueryable{T}"/> sets and run
/// with the async methods below, so the Application layer needs no EF Core reference. Entities returned by queries on
/// the sets are tracked: change them and call <see cref="SaveChangesAsync"/> once; that single save is atomic.
/// Tenant-owned sets are already filtered to the current tenant.
/// </summary>
public interface IAppDbContext
{
    IQueryable<Tenant> Tenants { get; }

    IQueryable<TenantSetting> TenantSettings { get; }

    IQueryable<Branch> Branches { get; }

    IQueryable<Warehouse> Warehouses { get; }

    IQueryable<Feature> Features { get; }

    IQueryable<FeatureDependency> FeatureDependencies { get; }

    IQueryable<FeaturePlan> FeaturePlans { get; }

    IQueryable<PlanFeature> PlanFeatures { get; }

    IQueryable<TenantFeature> TenantFeatures { get; }

    IQueryable<TenantFeatureHistory> TenantFeatureHistory { get; }

    IQueryable<AuditLog> AuditLogs { get; }

    void Add<TEntity>(TEntity entity)
        where TEntity : class;

    void AddRange<TEntity>(IEnumerable<TEntity> entities)
        where TEntity : class;

    Task<int> SaveChangesAsync(CancellationToken cancellationToken = default);

    Task<List<T>> ToListAsync<T>(IQueryable<T> query, CancellationToken cancellationToken = default);

    Task<T?> FirstOrDefaultAsync<T>(IQueryable<T> query, CancellationToken cancellationToken = default);

    Task<bool> AnyAsync<T>(IQueryable<T> query, CancellationToken cancellationToken = default);

    Task<int> CountAsync<T>(IQueryable<T> query, CancellationToken cancellationToken = default);

    /// <summary>Runs <paramref name="work"/> in one database transaction (for work that must save more than once).</summary>
    Task<TResult> InTransactionAsync<TResult>(Func<CancellationToken, Task<TResult>> work, CancellationToken cancellationToken = default);
}
