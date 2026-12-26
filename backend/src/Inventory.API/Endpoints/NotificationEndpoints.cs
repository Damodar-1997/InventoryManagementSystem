using Inventory.API.Infrastructure;
using Inventory.API.Security;
using Inventory.Application.Notifications;
using Inventory.Domain.Authorization;
using Inventory.Domain.Features;

namespace Inventory.API.Endpoints;

/// <summary>
/// Notifications (Phase 7): the signed-in user's own bell and history, the business's notification settings, its
/// mailbox for sending bills, and e-mailing a bill. The user is always taken from the token, never from the request.
/// </summary>
internal static class NotificationEndpoints
{
    public static RouteGroupBuilder MapNotificationEndpoints(this RouteGroupBuilder api)
    {
        var notifications = api.MapGroup("/notifications").WithTags("Notifications").RequireFeature(FeatureCodes.Notifications);

        notifications.MapGet("/", async ([AsParameters] NotificationQuery query, INotificationService service, CancellationToken ct) =>
                TypedResults.Ok(await service.ListAsync(query, ct)))
            .RequirePermission(PermissionCodes.NotificationsView)
            .WithSummary("The user's notifications, newest first; unread=true for unread only.");

        notifications.MapGet("/unread-count", async (INotificationService service, CancellationToken ct) => TypedResults.Ok(await service.UnreadCountAsync(ct)))
            .RequirePermission(PermissionCodes.NotificationsView)
            .WithSummary("How many unread notifications the bell shows.");

        notifications.MapPost("/{id:guid}/read", async (Guid id, INotificationService service, CancellationToken ct) => (await service.MarkReadAsync(id, ct)).ToHttp())
            .RequirePermission(PermissionCodes.NotificationsView);

        notifications.MapPost("/read-all", async (INotificationService service, CancellationToken ct) => TypedResults.Ok(await service.MarkAllReadAsync(ct)))
            .RequirePermission(PermissionCodes.NotificationsView);

        notifications.MapGet("/settings", async (INotificationService service, CancellationToken ct) => TypedResults.Ok(await service.GetSettingsAsync(ct)))
            .RequirePermission(PermissionCodes.NotificationsView);

        notifications.MapPut("/settings", async (NotificationSettings body, INotificationService service, CancellationToken ct) =>
                (await service.UpdateSettingsAsync(body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.NotificationsSettingsManage)
            .WithSummary("Switch each notification type on or off, the daily summary time, and automatic bill e-mails.");

        var email = api.MapGroup("/settings/email").WithTags("Settings");
        email.MapGet("/", async (IEmailSettingsService service, CancellationToken ct) => TypedResults.Ok(await service.GetAsync(ct)))
            .AlwaysOn().RequirePermission(PermissionCodes.SettingsView)
            .WithSummary("The business's mailbox for sending bills. The password is never returned.");

        email.MapPut("/", async (UpdateEmailSettingsRequest body, IEmailSettingsService service, CancellationToken ct) => (await service.UpdateAsync(body, ct)).ToHttp())
            .AlwaysOn().RequirePermission(PermissionCodes.SettingsManage);

        email.MapPost("/test", async (SendTestEmailRequest body, IEmailSettingsService service, CancellationToken ct) => (await service.SendTestAsync(body, ct)).ToHttp())
            .AlwaysOn().RequirePermission(PermissionCodes.SettingsManage)
            .WithSummary("Queues a test e-mail (to the given address, or the user's own).");

        var whatsApp = api.MapGroup("/settings/whatsapp").WithTags("Settings");
        whatsApp.MapGet("/", async (IWhatsAppSettingsService service, CancellationToken ct) => TypedResults.Ok(await service.GetAsync(ct)))
            .AlwaysOn().RequirePermission(PermissionCodes.SettingsView)
            .WithSummary("The business's WhatsApp Business connection and templates. The access token is never returned.");

        whatsApp.MapPut("/", async (UpdateWhatsAppSettingsRequest body, IWhatsAppSettingsService service, CancellationToken ct) => (await service.UpdateAsync(body, ct)).ToHttp())
            .AlwaysOn().RequirePermission(PermissionCodes.SettingsManage);

        whatsApp.MapPost("/test", async (SendWhatsAppRequest body, IWhatsAppSettingsService service, CancellationToken ct) => (await service.SendTestAsync(body, ct)).ToHttp())
            .AlwaysOn().RequirePermission(PermissionCodes.SettingsManage)
            .WithSummary("Queues Meta's hello_world template to a number, to check the connection.");

        api.MapGet("/sales/messaging", async (ICustomerWhatsAppService service, CancellationToken ct) => TypedResults.Ok(await service.StatusAsync(ct)))
            .WithTags("Sales").RequireFeature(FeatureCodes.Sales).RequirePermission(PermissionCodes.SalesView)
            .WithSummary("Whether WhatsApp and e-mail are set up, and whether bills and receipts are sent by themselves.");

        api.MapPost("/customers/{id:guid}/whatsapp-reminder", async (Guid id, SendWhatsAppRequest body, ICustomerWhatsAppService service, CancellationToken ct) =>
                (await service.SendDueReminderAsync(id, body, ct)).ToHttp())
            .WithTags("Customers").RequireFeature(FeatureCodes.Customers).RequirePermission(PermissionCodes.SalesPaymentCollect)
            .WithSummary("Sends the customer a WhatsApp reminder of what they owe (approved reminder template).");

        var invoices = api.MapGroup("/sales/invoices").WithTags("Sales").RequireFeature(FeatureCodes.Sales);
        invoices.MapPost("/{id:guid}/email", async (Guid id, EmailInvoiceRequest body, IInvoiceEmailService service, CancellationToken ct) =>
                (await service.QueueAsync(id, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.SalesView)
            .WithSummary("E-mails the bill to the customer (or the given address) through the business's mailbox.");

        invoices.MapPost("/{id:guid}/whatsapp", async (Guid id, SendWhatsAppRequest body, ICustomerWhatsAppService service, CancellationToken ct) =>
                (await service.SendInvoiceAsync(id, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.SalesView)
            .WithSummary("Sends the bill on WhatsApp to the customer's mobile (or the given number) through the business's WhatsApp Business number.");

        invoices.MapGet("/{id:guid}/whatsapp", async (Guid id, ICustomerWhatsAppService service, CancellationToken ct) => (await service.ListInvoiceAsync(id, ct)).ToHttp())
            .RequirePermission(PermissionCodes.SalesView)
            .WithSummary("WhatsApp messages of this bill and whether they were sent.");

        invoices.MapGet("/{id:guid}/emails", async (Guid id, IInvoiceEmailService service, CancellationToken ct) => (await service.ListAsync(id, ct)).ToHttp())
            .RequirePermission(PermissionCodes.SalesView)
            .WithSummary("E-mails of this bill and whether they were sent.");

        return api;
    }
}
