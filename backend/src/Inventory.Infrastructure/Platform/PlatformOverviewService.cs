using System.Diagnostics;
using Inventory.Application.Abstractions;
using Inventory.Application.Features;
using Inventory.Application.Platform;
using Inventory.Application.Tenancy;
using Inventory.Domain.Billing;
using Inventory.Domain.Catalog;
using Inventory.Domain.Messaging;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Email;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Platform;

/// <inheritdoc cref="IPlatformOverviewService"/>
/// <remarks>
/// Super Admin only, in system scope. Everything here is a count, a size or a time: no names, prices or documents of a
/// business are read (docs/design/09 Q8). A business's own tables are read only inside its tenant scope; the
/// platform-wide message and file totals add up rows of every business without returning any of them.
/// </remarks>
internal sealed class PlatformOverviewService(
    InventoryDbContext db,
    ITenantContext context,
    ITenantService tenants,
    IFeatureGate features,
    EmailOptions email,
    IClock clock) : IPlatformOverviewService
{
    private const int ListSize = 10;

    public async Task<PlatformDashboard> GetDashboardAsync(CancellationToken cancellationToken)
    {
        var now = clock.UtcNow;
        var byStatus = await db.TenantSet.AsNoTracking()
            .GroupBy(t => t.Status)
            .Select(g => new { g.Key, Count = g.Count() })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        int Count(TenantStatus status) => byStatus.Where(s => s.Key == status).Sum(s => s.Count);
        var since30 = now.AddDays(-30);
        var newBusinesses = await db.TenantSet.CountAsync(t => t.CreatedAt >= since30, cancellationToken).ConfigureAwait(false);

        // Business accounts only: the Super Admin's own account has no tenant.
        var users = db.Users.AsNoTracking().Where(u => u.TenantId != null);
        var today = new DateTimeOffset(now.UtcDateTime.Date, TimeSpan.Zero);
        var since7 = now.AddDays(-7);
        var userCounts = new PlatformUserCounts(
            await users.CountAsync(cancellationToken).ConfigureAwait(false),
            await users.CountAsync(u => u.IsActive, cancellationToken).ConfigureAwait(false),
            await users.CountAsync(u => u.LastLoginAt >= today, cancellationToken).ConfigureAwait(false),
            await users.CountAsync(u => u.LastLoginAt >= since7, cancellationToken).ConfigureAwait(false));

        var plans = await db.FeaturePlanSet.AsNoTracking().ToListAsync(cancellationToken).ConfigureAwait(false);
        var byPlan = await db.TenantSet.AsNoTracking()
            .GroupBy(t => t.PlanId)
            .Select(g => new { PlanId = g.Key, Count = g.Count() })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var planCounts = plans
            .OrderBy(p => p.Code, StringComparer.Ordinal)
            .Select(p => new PlanTenantCount(p.Code, p.Name, byPlan.Where(b => b.PlanId == p.Id).Sum(b => b.Count)))
            .Append(new PlanTenantCount(null, null, byPlan.Where(b => b.PlanId == null || plans.All(p => p.Id != b.PlanId)).Sum(b => b.Count)))
            .Where(p => p.PlanCode is not null || p.Tenants > 0)
            .ToList();

        var waiting = await tenants.ListAsync(new TenantListQuery(null, "pending", 1, ListSize), cancellationToken).ConfigureAwait(false);
        var newest = await tenants.ListAsync(new TenantListQuery(null, null, 1, 5), cancellationToken).ConfigureAwait(false);

        return new PlatformDashboard(
            new PlatformTenantCounts(byStatus.Sum(s => s.Count), Count(TenantStatus.Pending), Count(TenantStatus.Active),
                Count(TenantStatus.Suspended), Count(TenantStatus.Deactivated), newBusinesses),
            userCounts,
            planCounts,
            waiting.Items,
            newest.Items);
    }

    public async Task<Result<TenantUsage>> GetUsageAsync(Guid tenantId, CancellationToken cancellationToken)
    {
        if (!await db.TenantSet.AnyAsync(t => t.Id == tenantId, cancellationToken).ConfigureAwait(false))
        {
            return Error.NotFound("Tenant");
        }

        var since30 = clock.UtcNow.AddDays(-30);
        var lastActivity = await db.AuditLogSet.AsNoTracking().Where(a => a.TenantId == tenantId)
            .MaxAsync(a => (DateTimeOffset?)a.OccurredAt, cancellationToken).ConfigureAwait(false);
        var featuresOn = (await features.GetEffectiveAsync(tenantId, cancellationToken).ConfigureAwait(false)).Count;

        using (context.BeginTenantScope(tenantId))
        {
            var users = db.Users.AsNoTracking();
            var files = db.Files.AsNoTracking().Where(f => !f.IsDeleted);
            return new TenantUsage(
                tenantId,
                Users: await users.CountAsync(cancellationToken).ConfigureAwait(false),
                ActiveUsers: await users.CountAsync(u => u.IsActive, cancellationToken).ConfigureAwait(false),
                Branches: await db.BranchSet.CountAsync(b => b.IsActive, cancellationToken).ConfigureAwait(false),
                Warehouses: await db.WarehouseSet.CountAsync(w => w.IsActive, cancellationToken).ConfigureAwait(false),
                Products: await db.Products.CountAsync(p => p.Status != ProductStatus.Archived, cancellationToken).ConfigureAwait(false),
                ActiveProducts: await db.Products.CountAsync(p => p.Status == ProductStatus.Active, cancellationToken).ConfigureAwait(false),
                Customers: await db.Customers.CountAsync(c => c.IsActive, cancellationToken).ConfigureAwait(false),
                Invoices: await db.SalesInvoices.CountAsync(i => i.Status == InvoiceStatus.Posted, cancellationToken).ConfigureAwait(false),
                InvoicesLast30Days: await db.SalesInvoices.CountAsync(i => i.Status == InvoiceStatus.Posted && i.CreatedAt >= since30, cancellationToken).ConfigureAwait(false),
                Devices: await db.Devices.CountAsync(d => d.RevokedAt == null, cancellationToken).ConfigureAwait(false),
                StoredFiles: await files.CountAsync(cancellationToken).ConfigureAwait(false),
                StorageBytes: await files.SumAsync(f => (long?)f.SizeBytes, cancellationToken).ConfigureAwait(false) ?? 0,
                FeaturesOn: featuresOn,
                LastSignInAt: await users.MaxAsync(u => u.LastLoginAt, cancellationToken).ConfigureAwait(false),
                LastActivityAt: lastActivity);
        }
    }

    public async Task<SystemStatus> GetSystemStatusAsync(string appVersion, string environment, CancellationToken cancellationToken)
    {
        var database = await CheckDatabaseAsync(cancellationToken).ConfigureAwait(false);
        var messages = new MessageQueueStatus(0, 0, 0, 0);
        var storedFiles = 0;
        var storageBytes = 0L;
        if (database.Ok)
        {
            var since7 = clock.UtcNow.AddDays(-7);
            var emails = db.OutboundEmails.IgnoreQueryFilters().AsNoTracking();
            var whatsApp = db.OutboundWhatsApp.IgnoreQueryFilters().AsNoTracking();
            messages = new MessageQueueStatus(
                await emails.CountAsync(e => e.Status == OutboundEmailStatuses.Pending, cancellationToken).ConfigureAwait(false),
                await emails.CountAsync(e => e.Status == OutboundEmailStatuses.Failed && e.CreatedAt >= since7, cancellationToken).ConfigureAwait(false),
                await whatsApp.CountAsync(e => e.Status == OutboundEmailStatuses.Pending, cancellationToken).ConfigureAwait(false),
                await whatsApp.CountAsync(e => e.Status == OutboundEmailStatuses.Failed && e.CreatedAt >= since7, cancellationToken).ConfigureAwait(false));
            var files = db.Files.IgnoreQueryFilters().AsNoTracking().Where(f => !f.IsDeleted);
            storedFiles = await files.CountAsync(cancellationToken).ConfigureAwait(false);
            storageBytes = await files.SumAsync(f => (long?)f.SizeBytes, cancellationToken).ConfigureAwait(false) ?? 0;
        }

        using var process = Process.GetCurrentProcess();
        return new SystemStatus(
            appVersion,
            environment,
            clock.UtcNow,
            new DateTimeOffset(process.StartTime.ToUniversalTime(), TimeSpan.Zero),
            database,
            messages,
            storedFiles,
            storageBytes,
            PlatformEmailConfigured: !string.IsNullOrWhiteSpace(email.Platform.Host));
    }

    private async Task<DatabaseStatus> CheckDatabaseAsync(CancellationToken ct)
    {
        try
        {
            var version = await db.Database.SqlQueryRaw<string>("SELECT current_setting('server_version') AS \"Value\"")
                .SingleAsync(ct).ConfigureAwait(false);
            var size = await db.Database.SqlQueryRaw<long>("SELECT pg_database_size(current_database()) AS \"Value\"")
                .SingleAsync(ct).ConfigureAwait(false);
            return new DatabaseStatus(true, version, size, null);
        }
        catch (Exception ex) when (ex is Npgsql.NpgsqlException or InvalidOperationException or TimeoutException)
        {
            return new DatabaseStatus(false, null, null, "The database did not answer.");
        }
    }
}
