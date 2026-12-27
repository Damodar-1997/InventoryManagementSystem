using System.Globalization;
using Inventory.Application.Abstractions;
using Inventory.Application.Features;
using Inventory.Application.Notifications;
using Inventory.Domain.Authorization;
using Inventory.Domain.Billing;
using Inventory.Domain.Catalog;
using Inventory.Domain.Features;
using Inventory.Domain.Messaging;
using Inventory.Domain.Stock;
using Inventory.Infrastructure.Email;
using Inventory.Infrastructure.Persistence;
using Inventory.Infrastructure.Stock;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Inventory.Infrastructure.Notifications;

/// <summary>
/// The evening summary: once the business's summary time has passed (its own time zone), owners and managers get the
/// day's sales, bills, collections, dues and stock alerts. Sent once a day per business, even across restarts.
/// </summary>
internal sealed partial class DailySummaryJob(
    IServiceScopeFactory scopes,
    EmailOptions options,
    ILogger<DailySummaryJob> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            using var timer = new PeriodicTimer(TimeSpan.FromMinutes(Math.Max(1, options.DailySummaryIntervalMinutes)));
            while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false))
            {
                await RunOnceAsync(stoppingToken).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Shutting down.
        }
    }

    /// <summary>Sends the summaries that are due. Returns how many businesses got one.</summary>
    public async Task<int> RunOnceAsync(CancellationToken ct)
    {
        List<Guid> tenantIds;
        try
        {
            var scope = scopes.CreateAsyncScope();
            await using (scope.ConfigureAwait(false))
            {
                scope.ServiceProvider.GetRequiredService<TenantContext>().EnterSystemScope();
                var db = scope.ServiceProvider.GetRequiredService<InventoryDbContext>();
                tenantIds = await db.TenantSet.AsNoTracking().Select(t => t.Id).ToListAsync(ct).ConfigureAwait(false);
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            LogFailed(logger, ex);
            return 0;
        }

        var sent = 0;
        foreach (var tenantId in tenantIds)
        {
            try
            {
                if (await RunForTenantAsync(tenantId, ct).ConfigureAwait(false))
                {
                    sent++;
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                LogTenantFailed(logger, tenantId, ex);
            }
        }

        return sent;
    }

    private async Task<bool> RunForTenantAsync(Guid tenantId, CancellationToken ct)
    {
        var scope = scopes.CreateAsyncScope();
        await using (scope.ConfigureAwait(false))
        {
            var services = scope.ServiceProvider;
            var tenant = services.GetRequiredService<TenantContext>();
            tenant.EnterSystemScope();
            using (tenant.BeginTenantScope(tenantId))
            {
                var features = services.GetRequiredService<IFeatureGate>();
                if (!await features.IsEnabledAsync(FeatureCodes.Notifications, ct).ConfigureAwait(false)
                    || !await features.IsEnabledAsync(FeatureCodes.Sales, ct).ConfigureAwait(false))
                {
                    return false;
                }

                var settings = await services.GetRequiredService<NotificationSettingsStore>().GetAsync(ct).ConfigureAwait(false);
                var time = services.GetRequiredService<TenantTime>();
                var now = await time.LocalNowAsync(ct).ConfigureAwait(false);
                if (!settings.DailySummary
                    || !TimeOnly.TryParseExact(settings.DailySummaryTime, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var at)
                    || TimeOnly.FromDateTime(now) < at)
                {
                    return false;
                }

                var today = DateOnly.FromDateTime(now);
                var key = $"{NotificationTypes.DailySummary}:{today:yyyy-MM-dd}";
                var db = services.GetRequiredService<InventoryDbContext>();
                if (await db.Notifications.AnyAsync(n => n.DedupeKey == key, ct).ConfigureAwait(false))
                {
                    return false;
                }

                var dayStart = await time.StartOfDayAsync(today, ct).ConfigureAwait(false);
                var dayEnd = await time.StartOfDayAsync(today.AddDays(1), ct).ConfigureAwait(false);
                var bills = await db.SalesInvoices.AsNoTracking().Where(i => i.InvoiceDate == today && i.Status == InvoiceStatus.Posted)
                    .GroupBy(_ => 1).Select(g => new { Amount = g.Sum(i => i.GrandTotal), Count = g.Count() })
                    .FirstOrDefaultAsync(ct).ConfigureAwait(false);
                var cancelled = await db.SalesInvoices.AsNoTracking().CountAsync(i => i.InvoiceDate == today && i.Status == InvoiceStatus.Cancelled, ct).ConfigureAwait(false);
                var payments = await db.SalesPayments.AsNoTracking().Where(p => p.CreatedAt >= dayStart && p.CreatedAt < dayEnd)
                    .Select(p => new { p.PaymentKind, p.Amount }).ToListAsync(ct).ConfigureAwait(false);
                var collected = payments.Sum(p => p.PaymentKind == PaymentKind.Refund ? -p.Amount : p.Amount);
                var dues = await db.SalesInvoices.AsNoTracking().Where(i => i.Status == InvoiceStatus.Posted && i.AmountDue > 0)
                    .SumAsync(i => (decimal?)i.AmountDue, ct).ConfigureAwait(false) ?? 0;
                var stock = await db.Products.AsNoTracking().Where(p => p.Status == ProductStatus.Active)
                    .Select(p => new
                    {
                        p.MinStockLevel,
                        Available = db.StockBalances.Where(b => b.ProductId == p.Id).Sum(b => (decimal?)(b.QtyOnHand - b.QtyReserved)) ?? 0,
                    })
                    .ToListAsync(ct).ConfigureAwait(false);
                var levels = stock.Select(s => StockLevels.Of(s.Available, s.MinStockLevel)).ToList();
                var low = levels.Count(l => l == StockLevel.Low);
                var outOfStock = levels.Count(l => l == StockLevel.Out);

                var parts = new List<string>
                {
                    $"Sales {InvoiceEmailRenderer.Money(bills?.Amount ?? 0)} from {Count(bills?.Count ?? 0, "bill", "bills")}",
                    $"collected {InvoiceEmailRenderer.Money(collected)}",
                };
                if (cancelled > 0)
                {
                    parts.Add($"{Count(cancelled, "bill", "bills")} cancelled");
                }

                if (dues > 0)
                {
                    parts.Add($"customer dues {InvoiceEmailRenderer.Money(dues)}");
                }

                if (low + outOfStock > 0)
                {
                    parts.Add($"{low} low on stock, {outOfStock} out of stock");
                }

                await services.GetRequiredService<INotificationPublisher>().PublishAsync(new NotificationMessage(
                    NotificationTypes.DailySummary, NotificationSeverities.Info,
                    $"Today's summary · {today.ToString("dd MMM yyyy", CultureInfo.InvariantCulture)}",
                    string.Join(" · ", parts) + ".",
                    null, null, null,
                    [PermissionCodes.SalesView, PermissionCodes.ReportsAllUsers],
                    DedupeKey: key,
                    AllBranchesOnly: true), ct).ConfigureAwait(false);
                await db.SaveChangesAsync(ct).ConfigureAwait(false);
                return true;
            }
        }
    }

    private static string Count(int n, string one, string many) => $"{n} {(n == 1 ? one : many)}";

    [LoggerMessage(Level = LogLevel.Error, Message = "Daily summary run failed")]
    private static partial void LogFailed(ILogger logger, Exception exception);

    [LoggerMessage(Level = LogLevel.Error, Message = "Daily summary failed for tenant {TenantId}")]
    private static partial void LogTenantFailed(ILogger logger, Guid tenantId, Exception exception);
}
