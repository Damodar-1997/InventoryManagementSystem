using Inventory.Application.Abstractions;
using Inventory.Application.Notifications;
using Inventory.Domain.Messaging;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Inventory.Infrastructure.WhatsApp;

/// <summary>
/// Sends queued WhatsApp messages (sys.outbound_whatsapp) every few seconds, each business through its own WhatsApp
/// Business number. Retried like e-mail; a final failure is kept with WhatsApp's reason and the person who sent it (the
/// cashier, for a bill sent by itself) gets a notification.
/// </summary>
internal sealed partial class WhatsAppOutboxWorker(
    IServiceScopeFactory scopes,
    WhatsAppOptions options,
    IClock clock,
    ILogger<WhatsAppOutboxWorker> logger) : BackgroundService
{
    private const int BatchSize = 50;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(Math.Max(1, options.OutboxIntervalSeconds)));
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

    /// <summary>Sends every message that is due. Returns how many were tried.</summary>
    public async Task<int> RunOnceAsync(CancellationToken ct)
    {
        List<(Guid TenantId, Guid Id)> due;
        try
        {
            var scope = scopes.CreateAsyncScope();
            await using (scope.ConfigureAwait(false))
            {
                scope.ServiceProvider.GetRequiredService<TenantContext>().EnterSystemScope();
                var db = scope.ServiceProvider.GetRequiredService<InventoryDbContext>();
                var now = clock.UtcNow;
                due = (await db.OutboundWhatsApp.IgnoreQueryFilters().AsNoTracking()
                    .Where(m => m.Status == OutboundEmailStatuses.Pending && m.NextAttemptAt <= now)
                    .OrderBy(m => m.NextAttemptAt)
                    .Take(BatchSize)
                    .Select(m => new { m.TenantId, m.Id })
                    .ToListAsync(ct).ConfigureAwait(false))
                    .Select(x => (x.TenantId, x.Id)).ToList();
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            LogFailed(logger, ex);
            return 0;
        }

        foreach (var group in due.GroupBy(x => x.TenantId))
        {
            try
            {
                await SendForTenantAsync(group.Key, group.Select(x => x.Id).ToList(), ct).ConfigureAwait(false);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                LogTenantFailed(logger, group.Key, ex);
            }
        }

        return due.Count;
    }

    private async Task SendForTenantAsync(Guid tenantId, List<Guid> ids, CancellationToken ct)
    {
        var scope = scopes.CreateAsyncScope();
        await using (scope.ConfigureAwait(false))
        {
            var services = scope.ServiceProvider;
            var tenant = services.GetRequiredService<TenantContext>();
            tenant.EnterSystemScope();
            using (tenant.BeginTenantScope(tenantId))
            {
                var db = services.GetRequiredService<InventoryDbContext>();
                var sender = services.GetRequiredService<WhatsAppSender>();
                var publisher = services.GetRequiredService<INotificationPublisher>();
                var (connection, problem) = await services.GetRequiredService<WhatsAppSettingsStore>().ForSendingAsync(ct).ConfigureAwait(false);
                foreach (var id in ids)
                {
                    var message = await db.OutboundWhatsApp.FirstOrDefaultAsync(m => m.Id == id && m.Status == OutboundEmailStatuses.Pending, ct).ConfigureAwait(false);
                    if (message is null)
                    {
                        continue;
                    }

                    try
                    {
                        if (connection is null)
                        {
                            throw new WhatsAppSendException(problem!, permanent: true);
                        }

                        var providerId = await sender.SendTemplateAsync(
                            connection, message.ToNumber, message.TemplateName, message.LanguageCode, message.Parameters, message.Id, ct).ConfigureAwait(false);
                        message.MarkSent(providerId, clock.UtcNow);
                    }
                    catch (WhatsAppSendException ex)
                    {
                        message.MarkFailed(ex.Message, ex.Permanent, clock.UtcNow);
                        LogSendFailed(logger, tenantId, message.Id, message.Attempts, ex.Message);
                        if (message.Status == OutboundEmailStatuses.Failed && message.CreatedBy is { } sentBy)
                        {
                            await publisher.PublishAsync(new NotificationMessage(
                                NotificationTypes.WhatsAppFailed, NotificationSeverities.Warning,
                                $"WhatsApp to +{message.ToNumber} failed",
                                ex.Message,
                                null,
                                message.EntityType ?? "outbound_whatsapp",
                                message.EntityId ?? message.Id,
                                [],
                                OnlyUserId: sentBy), ct).ConfigureAwait(false);
                        }
                    }

                    await db.SaveChangesAsync(ct).ConfigureAwait(false);
                }
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Error, Message = "WhatsApp outbox run failed")]
    private static partial void LogFailed(ILogger logger, Exception exception);

    [LoggerMessage(Level = LogLevel.Error, Message = "WhatsApp outbox failed for tenant {TenantId}")]
    private static partial void LogTenantFailed(ILogger logger, Guid tenantId, Exception exception);

    [LoggerMessage(Level = LogLevel.Warning, Message = "WhatsApp message {MessageId} of tenant {TenantId} failed (attempt {Attempt}): {Reason}")]
    private static partial void LogSendFailed(ILogger logger, Guid tenantId, Guid messageId, int attempt, string reason);
}
