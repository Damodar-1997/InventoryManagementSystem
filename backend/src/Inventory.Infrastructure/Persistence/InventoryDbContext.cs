using Inventory.Application.Abstractions;
using Inventory.Domain.Audit;
using Inventory.Domain.Billing;
using Inventory.Domain.Catalog;
using Inventory.Domain.Common;
using Inventory.Domain.Documents;
using Inventory.Domain.Files;
using Inventory.Domain.Features;
using Inventory.Domain.Messaging;
using Inventory.Domain.Stock;
using Inventory.Domain.Sync;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Identity;
using Inventory.Infrastructure.Persistence.Configurations;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Persistence;

/// <summary>
/// The single EF Core context (one database, one PostgreSQL schema per module). Tenant-owned entities get a global
/// query filter on <see cref="CurrentTenantId"/>; <see cref="TenantGuardInterceptor"/> stamps and checks tenant ids on save,
/// and PostgreSQL RLS repeats the check for the ims_app role.
/// </summary>
public sealed class InventoryDbContext(DbContextOptions<InventoryDbContext> options, ITenantContext tenantContext)
    : IdentityDbContext<AppUser, AppRole, Guid, IdentityUserClaim<Guid>, IdentityUserRole<Guid>, IdentityUserLogin<Guid>,
        IdentityRoleClaim<Guid>, IdentityUserToken<Guid>>(options), IAppDbContext
{
    /// <summary>Read by the query filters on every query (EF parameterizes it), so tenant scopes apply immediately.</summary>
    public Guid? CurrentTenantId => tenantContext.TenantId;

    /// <summary>System scope without a tenant scope: platform work that may see every tenant's accounts.</summary>
    public bool CurrentSeesAllAccounts => tenantContext.IsSystemScope && tenantContext.TenantId == null;

    public DbSet<Tenant> TenantSet => Set<Tenant>();

    public DbSet<TenantSetting> TenantSettingSet => Set<TenantSetting>();

    public DbSet<Branch> BranchSet => Set<Branch>();

    public DbSet<Warehouse> WarehouseSet => Set<Warehouse>();

    public DbSet<Feature> FeatureSet => Set<Feature>();

    public DbSet<FeatureDependency> FeatureDependencySet => Set<FeatureDependency>();

    public DbSet<FeaturePlan> FeaturePlanSet => Set<FeaturePlan>();

    public DbSet<PlanFeature> PlanFeatureSet => Set<PlanFeature>();

    public DbSet<TenantFeature> TenantFeatureSet => Set<TenantFeature>();

    public DbSet<TenantFeatureHistory> TenantFeatureHistorySet => Set<TenantFeatureHistory>();

    public DbSet<AuditLog> AuditLogSet => Set<AuditLog>();

    public DbSet<Permission> Permissions => Set<Permission>();

    public DbSet<RolePermission> RolePermissions => Set<RolePermission>();

    public DbSet<UserPermission> UserPermissions => Set<UserPermission>();

    public DbSet<UserBranch> UserBranches => Set<UserBranch>();

    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();

    public DbSet<LoginHistory> LoginHistory => Set<LoginHistory>();

    public DbSet<Category> Categories => Set<Category>();

    public DbSet<UnitOfMeasure> Units => Set<UnitOfMeasure>();

    public DbSet<Product> Products => Set<Product>();

    public DbSet<ProductUnit> ProductUnits => Set<ProductUnit>();

    public DbSet<ProductBarcode> ProductBarcodes => Set<ProductBarcode>();

    public DbSet<FileAttachment> Files => Set<FileAttachment>();

    public DbSet<ProductBatch> ProductBatches => Set<ProductBatch>();

    public DbSet<StockBalance> StockBalances => Set<StockBalance>();

    public DbSet<StockTransaction> StockTransactions => Set<StockTransaction>();

    public DbSet<StockAdjustment> StockAdjustments => Set<StockAdjustment>();

    public DbSet<StockAdjustmentItem> StockAdjustmentItems => Set<StockAdjustmentItem>();

    public DbSet<DocumentSequence> DocumentSequences => Set<DocumentSequence>();

    public DbSet<Customer> Customers => Set<Customer>();

    public DbSet<PartyLedgerEntry> PartyLedger => Set<PartyLedgerEntry>();

    public DbSet<MoneyAccount> MoneyAccounts => Set<MoneyAccount>();

    public DbSet<PaymentMethod> PaymentMethods => Set<PaymentMethod>();

    public DbSet<PaymentTransaction> PaymentTransactions => Set<PaymentTransaction>();

    public DbSet<SalesInvoice> SalesInvoices => Set<SalesInvoice>();

    public DbSet<SalesInvoiceItem> SalesInvoiceItems => Set<SalesInvoiceItem>();

    public DbSet<SalesPayment> SalesPayments => Set<SalesPayment>();

    public DbSet<SalesPaymentAllocation> SalesPaymentAllocations => Set<SalesPaymentAllocation>();

    public DbSet<Notification> Notifications => Set<Notification>();

    public DbSet<OutboundEmail> OutboundEmails => Set<OutboundEmail>();

    public DbSet<OutboundWhatsApp> OutboundWhatsApp => Set<OutboundWhatsApp>();

    public DbSet<Device> Devices => Set<Device>();

    public DbSet<SyncOperation> SyncOperations => Set<SyncOperation>();

    IQueryable<Tenant> IAppDbContext.Tenants => TenantSet;

    IQueryable<TenantSetting> IAppDbContext.TenantSettings => TenantSettingSet;

    IQueryable<Branch> IAppDbContext.Branches => BranchSet;

    IQueryable<Warehouse> IAppDbContext.Warehouses => WarehouseSet;

    IQueryable<Feature> IAppDbContext.Features => FeatureSet;

    IQueryable<FeatureDependency> IAppDbContext.FeatureDependencies => FeatureDependencySet;

    IQueryable<FeaturePlan> IAppDbContext.FeaturePlans => FeaturePlanSet;

    IQueryable<PlanFeature> IAppDbContext.PlanFeatures => PlanFeatureSet;

    IQueryable<TenantFeature> IAppDbContext.TenantFeatures => TenantFeatureSet;

    IQueryable<TenantFeatureHistory> IAppDbContext.TenantFeatureHistory => TenantFeatureHistorySet;

    IQueryable<AuditLog> IAppDbContext.AuditLogs => AuditLogSet;

    void IAppDbContext.Add<TEntity>(TEntity entity) => Set<TEntity>().Add(entity);

    void IAppDbContext.AddRange<TEntity>(IEnumerable<TEntity> entities) => Set<TEntity>().AddRange(entities);

    public Task<List<T>> ToListAsync<T>(IQueryable<T> query, CancellationToken cancellationToken = default) =>
        EntityFrameworkQueryableExtensions.ToListAsync(query, cancellationToken);

    public Task<T?> FirstOrDefaultAsync<T>(IQueryable<T> query, CancellationToken cancellationToken = default) =>
        EntityFrameworkQueryableExtensions.FirstOrDefaultAsync(query, cancellationToken);

    public Task<bool> AnyAsync<T>(IQueryable<T> query, CancellationToken cancellationToken = default) =>
        EntityFrameworkQueryableExtensions.AnyAsync(query, cancellationToken);

    public Task<int> CountAsync<T>(IQueryable<T> query, CancellationToken cancellationToken = default) =>
        EntityFrameworkQueryableExtensions.CountAsync(query, cancellationToken);

    public async Task<TResult> InTransactionAsync<TResult>(Func<CancellationToken, Task<TResult>> work, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(work);
        if (Database.CurrentTransaction is not null)
        {
            return await work(cancellationToken).ConfigureAwait(false);
        }

        await using var transaction = await Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        var result = await work(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        return result;
    }

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);

        // Trigram matching for product search (a trusted extension: the database owner can create it).
        builder.HasPostgresExtension("pg_trgm");
        builder.ApplyConfigurationsFromAssembly(typeof(InventoryDbContext).Assembly);
        IdentityModel.Configure(builder);

        // Layer 2 of tenant isolation (docs/design/03 §1.3): every tenant-owned entity is filtered.
        foreach (var entityType in builder.Model.GetEntityTypes().Where(t => typeof(ITenantOwned).IsAssignableFrom(t.ClrType)))
        {
            GetType().GetMethod(nameof(ApplyTenantFilter), System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .MakeGenericMethod(entityType.ClrType)
                .Invoke(this, [builder]);
        }

        // Accounts have a nullable tenant (platform users), so they are not ITenantOwned and not under RLS.
        // A tenant request still sees only its own tenant's users, roles, sessions and sign-in history.
        builder.Entity<AppUser>().HasQueryFilter(e => CurrentSeesAllAccounts || e.TenantId == CurrentTenantId);
        builder.Entity<AppRole>().HasQueryFilter(e => CurrentSeesAllAccounts || e.TenantId == CurrentTenantId);
        builder.Entity<RefreshToken>().HasQueryFilter(e => CurrentSeesAllAccounts || e.TenantId == CurrentTenantId);
        builder.Entity<LoginHistory>().HasQueryFilter(e => CurrentSeesAllAccounts || e.TenantId == CurrentTenantId);
    }

    private void ApplyTenantFilter<TEntity>(ModelBuilder builder)
        where TEntity : class, ITenantOwned =>
        builder.Entity<TEntity>().HasQueryFilter(e => e.TenantId == CurrentTenantId);
}
