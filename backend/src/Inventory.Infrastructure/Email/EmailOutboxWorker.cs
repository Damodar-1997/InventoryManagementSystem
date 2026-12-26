using Inventory.Application.Abstractions;
using Inventory.Application.Notifications;
using Inventory.Domain.Messaging;
using Inventory.Infrastructure.Billing;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Inventory.Infrastructure.Email;

/// <summary>
/// Sends queued e-mails (sys.outbound_emails) every few seconds, each business through its own mailbox. Failures are
/// retried with a growing wait; a final failure is kept with the mail server's message and the person who sent it
/// gets a notification.
/// </summary>
internal sealed partial class EmailOutboxWorker(
    IServiceScopeFactory scopes,
    EmailOptions options,
    IClock clock,
    ILogger<EmailOutboxWorker> logger) : BackgroundService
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

    /// <summary>Sends every e-mail that is due. Returns how many were tried.</summary>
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
                due = (await db.OutboundEmails.IgnoreQueryFilters().AsNoTracking()
                    .Where(e => e.Status == OutboundEmailStatuses.Pending && e.NextAttemptAt <= now)
                    .OrderBy(e => e.NextAttemptAt)
                    .Take(BatchSize)
                    .Select(e => new { e.TenantId, e.Id })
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
                var store = services.GetRequiredService<EmailSettingsStore>();
                var views = services.GetRequiredService<InvoiceViews>();
                var sender = services.GetRequiredService<EmailSender>();
                var publisher = services.GetRequiredService<INotificationPublisher>();
                var (smtp, problem) = await store.ForSendingAsync(ct).ConfigureAwait(false);
                foreach (var id in ids)
                {
                    var email = await db.OutboundEmails.FirstOrDefaultAsync(e => e.Id == id && e.Status == OutboundEmailStatuses.Pending, ct).ConfigureAwait(false);
                    if (email is null)
                    {
                        continue;
                    }

                    try
                    {
                        if (smtp is null)
                        {
                            throw new EmailSendException(problem!, permanent: true);
                        }

                        var (subject, html, text) = (email.Subject, email.HtmlBody, email.TextBody);
                        if (email.Kind == OutboundEmail.InvoiceKind)
                        {
                            var invoice = await views.BuildAsync(email.EntityId!.Value, canCancel: false, ct).ConfigureAwait(false)
                                ?? throw new EmailSendException("The bill no longer exists.", permanent: true);
                            (subject, html, text) = InvoiceEmailRenderer.Render(invoice);
                        }

                        await sender.SendAsync(smtp, email.ToAddress, email.ToName, subject!, html!, text!, email.Id, ct).ConfigureAwait(false);
                        email.MarkSent(clock.UtcNow);
                    }
                    catch (EmailSendException ex)
                    {
                        email.MarkFailed(ex.Message, ex.Permanent, clock.UtcNow);
                        LogSendFailed(logger, tenantId, email.Id, email.Attempts, ex.Message);
                        if (email.Status == OutboundEmailStatuses.Failed && email.CreatedBy is { } sentBy)
                        {
                            await publisher.PublishAsync(new NotificationMessage(
                                NotificationTypes.EmailFailed, NotificationSeverities.Warning,
                                $"E-mail to {email.ToAddress} failed",
                                ex.Message,
                                null,
                                email.EntityType ?? "outbound_email",
                                email.EntityId ?? email.Id,
                                [],
                                OnlyUserId: sentBy), ct).ConfigureAwait(false);
                        }
                    }

                    await db.SaveChangesAsync(ct).ConfigureAwait(false);
                }
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Error, Message = "E-mail outbox run failed")]
    private static partial void LogFailed(ILogger logger, Exception exception);

    [LoggerMessage(Level = LogLevel.Error, Message = "E-mail outbox failed for tenant {TenantId}")]
    private static partial void LogTenantFailed(ILogger logger, Guid tenantId, Exception exception);

    [LoggerMessage(Level = LogLevel.Warning, Message = "E-mail {EmailId} of tenant {TenantId} failed (attempt {Attempt}): {Reason}")]
    private static partial void LogSendFailed(ILogger logger, Guid tenantId, Guid emailId, int attempt, string reason);
}
