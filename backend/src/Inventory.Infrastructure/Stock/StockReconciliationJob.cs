using Inventory.Application.Abstractions;
using Inventory.Application.Notifications;
using Inventory.Domain.Authorization;
using Inventory.Domain.Messaging;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Inventory.Infrastructure.Stock;

/// <summary>Section <c>Inventory:Reconciliation</c>.</summary>
public sealed class StockReconciliationOptions
{
    public const string SectionName = "Inventory:Reconciliation";

    public bool Enabled { get; set; } = true;

    public double IntervalHours { get; set; } = 24;

    public double InitialDelayMinutes { get; set; } = 10;
}

/// <summary>
/// Nightly ledger = balance check for every business (docs/design/04 §1.1). A difference should never happen, so it
/// is logged as critical with the rows involved and owners and managers get a critical notification. The result is
/// also available on demand at GET /api/v1/inventory/reconciliation.
/// </summary>
internal sealed partial class StockReconciliationJob(
    IServiceScopeFactory scopes,
    StockReconciliationOptions options,
    ILogger<StockReconciliationJob> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.Enabled || options.IntervalHours <= 0)
        {
            return;
        }

        try
        {
            await Task.Delay(TimeSpan.FromMinutes(Math.Max(0, options.InitialDelayMinutes)), stoppingToken).ConfigureAwait(false);
            using var timer = new PeriodicTimer(TimeSpan.FromHours(options.IntervalHours));
            do
            {
                await RunOnceAsync(stoppingToken).ConfigureAwait(false);
            }
            while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Shutting down.
        }
    }

    /// <summary>Checks every tenant once. Returns the number of mismatched balance rows found.</summary>
    public async Task<int> RunOnceAsync(CancellationToken ct)
    {
        var mismatched = 0;
        try
        {
            var scope = scopes.CreateAsyncScope();
            await using (scope.ConfigureAwait(false))
            {
                var tenant = scope.ServiceProvider.GetRequiredService<TenantContext>();
                tenant.EnterSystemScope();
                var db = scope.ServiceProvider.GetRequiredService<InventoryDbContext>();
                var reconciler = scope.ServiceProvider.GetRequiredService<StockReconciler>();
                var tenantIds = await db.TenantSet.AsNoTracking().Select(t => t.Id).ToListAsync(ct).ConfigureAwait(false);
                var balances = 0;
                foreach (var tenantId in tenantIds)
                {
                    using (tenant.BeginTenantScope(tenantId))
                    {
                        var result = await reconciler.RunAsync(ct).ConfigureAwait(false);
                        balances += result.BalancesChecked;
                        foreach (var m in result.Mismatches)
                        {
                            mismatched++;
                            LogMismatch(logger, tenantId, m.BalanceId, m.Sku, m.WarehouseName, m.BatchNo, m.OnHand, m.LedgerTotal);
                        }

                        if (result.Mismatches.Count > 0)
                        {
                            await NotifyOwnersAsync(tenantId, result.Mismatches.Count, ct).ConfigureAwait(false);
                        }
                    }
                }

                LogDone(logger, tenantIds.Count, balances, mismatched);
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            LogFailed(logger, ex);
        }

        return mismatched;
    }

    /// <summary>A critical notification to owners and managers, once a day per business (own scope: per-request caches stay per tenant).</summary>
    private async Task NotifyOwnersAsync(Guid tenantId, int count, CancellationToken ct)
    {
        var scope = scopes.CreateAsyncScope();
        await using (scope.ConfigureAwait(false))
        {
            var tenant = scope.ServiceProvider.GetRequiredService<TenantContext>();
            tenant.EnterSystemScope();
            using (tenant.BeginTenantScope(tenantId))
            {
                var clock = scope.ServiceProvider.GetRequiredService<IClock>();
                await scope.ServiceProvider.GetRequiredService<INotificationPublisher>().PublishAsync(new NotificationMessage(
                    NotificationTypes.StockMismatch, NotificationSeverities.Critical,
                    "Stock check found a difference",
                    $"{count} stock {(count == 1 ? "balance does" : "balances do")} not match the stock ledger. Open Inventory → Stock check, and contact support if it stays.",
                    null, null, null, [PermissionCodes.InventoryView],
                    DedupeKey: $"{NotificationTypes.StockMismatch}:{clock.UtcNow:yyyy-MM-dd}",
                    AllBranchesOnly: true), ct).ConfigureAwait(false);
                await scope.ServiceProvider.GetRequiredService<InventoryDbContext>().SaveChangesAsync(ct).ConfigureAwait(false);
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Critical, Message = "Stock ledger and balance disagree: tenant {TenantId}, balance {BalanceId} ({Sku}, {Warehouse}, batch {BatchNo}): on hand {OnHand}, ledger {Ledger}")]
    private static partial void LogMismatch(ILogger logger, Guid tenantId, Guid balanceId, string sku, string warehouse, string? batchNo, decimal onHand, decimal ledger);

    [LoggerMessage(Level = LogLevel.Information, Message = "Stock reconciliation checked {Tenants} businesses and {Balances} balance rows: {Mismatched} mismatched")]
    private static partial void LogDone(ILogger logger, int tenants, int balances, int mismatched);

    [LoggerMessage(Level = LogLevel.Error, Message = "Stock reconciliation failed")]
    private static partial void LogFailed(ILogger logger, Exception exception);
}
