using Inventory.Shared.Paging;
using Inventory.Shared.Results;

namespace Inventory.Application.Notifications;

// ---- In-app notifications ------------------------------------------------------------------------------------------

/// <summary>A notification of the signed-in user. <see cref="EntityType"/> + <see cref="EntityId"/> say what to open.</summary>
public sealed record NotificationView(
    Guid Id, string Type, string Severity, string Title, string Body, string? EntityType, Guid? EntityId, DateTimeOffset CreatedAt, DateTimeOffset? ReadAt);

public sealed record NotificationQuery(bool? Unread, int? Page, int? PageSize);

public sealed record UnreadCount(int Count);

/// <summary>
/// Which notifications the business wants (platform.tenant_settings, key "notifications"). Out-of-stock alerts follow
/// <see cref="LowStock"/>; stock-check problems and failed e-mails are always sent. <see cref="DailySummaryTime"/> is
/// HH:mm in the business's time zone. <see cref="EmailBillsAutomatically"/> e-mails every bill to a customer who has an
/// e-mail address, when the business's mailbox is set up.
/// </summary>
public sealed record NotificationSettings(
    bool NewBill = true,
    bool BillCancelled = true,
    bool PaymentReceived = true,
    bool LowStock = true,
    bool DailySummary = true,
    string DailySummaryTime = "21:00",
    bool EmailBillsAutomatically = true,
    bool WhatsAppBillsAutomatically = true,
    bool WhatsAppReceiptsAutomatically = true);

/// <summary>
/// What a module raises. Recipients are the business's active users who have notifications.view and every permission
/// in <see cref="RequiredPermissions"/>, and who work in <see cref="BranchId"/> (or in every branch when
/// <see cref="AllBranchesOnly"/>). <see cref="SkipActor"/> leaves out the user who did it; <see cref="OnlyUserId"/>
/// sends it to one user (who must still qualify).
/// </summary>
public sealed record NotificationMessage(
    string Type,
    string Severity,
    string Title,
    string Body,
    Guid? BranchId,
    string? EntityType,
    Guid? EntityId,
    IReadOnlyList<string> RequiredPermissions,
    string? DedupeKey = null,
    bool AllBranchesOnly = false,
    bool SkipActor = false,
    Guid? OnlyUserId = null);

/// <summary>
/// Raises notifications inside the caller's unit of work: rows are added to the context and saved with the business
/// change, so they cannot be lost or orphaned. Does nothing when the business has Notifications switched off or the
/// type switched off in its settings.
/// </summary>
public interface INotificationPublisher
{
    Task PublishAsync(NotificationMessage message, CancellationToken cancellationToken);
}

public interface INotificationService
{
    Task<PagedResult<NotificationView>> ListAsync(NotificationQuery query, CancellationToken cancellationToken);

    Task<UnreadCount> UnreadCountAsync(CancellationToken cancellationToken);

    Task<Result<NotificationView>> MarkReadAsync(Guid id, CancellationToken cancellationToken);

    Task<UnreadCount> MarkAllReadAsync(CancellationToken cancellationToken);

    Task<NotificationSettings> GetSettingsAsync(CancellationToken cancellationToken);

    Task<Result<NotificationSettings>> UpdateSettingsAsync(NotificationSettings settings, CancellationToken cancellationToken);
}

// ---- E-mail ----------------------------------------------------------------------------------------------------------

public static class EmailSecurityModes
{
    public const string StartTls = "starttls";
    public const string Ssl = "ssl";
    public const string None = "none";

    public static IReadOnlyList<string> All { get; } = [StartTls, Ssl, None];
}

/// <summary>The business's own mailbox (SMTP) for sending bills. The password is never sent back: only whether one is saved.</summary>
public sealed record EmailSettingsView(
    bool Configured, string? Host, int Port, string Security, string? UserName, bool HasPassword, string? FromAddress, string? FromName);

/// <summary>Leave <see cref="Password"/> null to keep the saved one; an empty string removes it. An empty host switches e-mail off.</summary>
public sealed record UpdateEmailSettingsRequest(
    string? Host, int? Port, string? Security, string? UserName, string? Password, string? FromAddress, string? FromName);

public sealed record SendTestEmailRequest(string? To);

public sealed record EmailInvoiceRequest(string? To);

/// <summary>An e-mail and where it stands: pending (waiting or retrying), sent, or failed with the mail server's message.</summary>
public sealed record EmailStatusView(
    Guid Id, string Kind, string ToAddress, string Status, int Attempts, string? LastError, DateTimeOffset CreatedAt, DateTimeOffset? SentAt);

public interface IEmailSettingsService
{
    Task<EmailSettingsView> GetAsync(CancellationToken cancellationToken);

    Task<Result<EmailSettingsView>> UpdateAsync(UpdateEmailSettingsRequest request, CancellationToken cancellationToken);

    Task<Result<EmailStatusView>> SendTestAsync(SendTestEmailRequest request, CancellationToken cancellationToken);
}

/// <summary>E-mails a bill to the customer through the business's mailbox (queued; the background worker sends it).</summary>
public interface IInvoiceEmailService
{
    Task<Result<EmailStatusView>> QueueAsync(Guid invoiceId, EmailInvoiceRequest request, CancellationToken cancellationToken);

    Task<Result<IReadOnlyList<EmailStatusView>>> ListAsync(Guid invoiceId, CancellationToken cancellationToken);
}

// ---- WhatsApp (Meta WhatsApp Cloud API, each business's own WhatsApp Business number) ----

/// <summary>
/// The business's WhatsApp Business connection. The access token is never returned: <see cref="HasAccessToken"/> says
/// whether one is saved. Messages use templates the business had approved in Meta's WhatsApp Manager:
/// bill {{1}} customer, {{2}} business, {{3}} bill number, {{4}} total, {{5}} amount due;
/// receipt {{1}} customer, {{2}} business, {{3}} amount received, {{4}} receipt number, {{5}} balance due;
/// reminder {{1}} customer, {{2}} business, {{3}} amount due.
/// </summary>
public sealed record WhatsAppSettingsView(
    bool Configured,
    string? PhoneNumberId,
    bool HasAccessToken,
    string? BillTemplate,
    string? ReceiptTemplate,
    string? ReminderTemplate,
    string LanguageCode);

/// <summary>An empty <see cref="PhoneNumberId"/> disconnects WhatsApp. <see cref="AccessToken"/>: null keeps the saved one, "" removes it.</summary>
public sealed record UpdateWhatsAppSettingsRequest(
    string? PhoneNumberId, string? AccessToken, string? BillTemplate, string? ReceiptTemplate, string? ReminderTemplate, string? LanguageCode);

/// <summary>A WhatsApp number to send to; empty means the customer's own mobile number.</summary>
public sealed record SendWhatsAppRequest(string? To);

public sealed record WhatsAppStatusView(
    Guid Id, string Kind, string ToNumber, string Status, int Attempts, string? LastError, DateTimeOffset CreatedAt, DateTimeOffset? SentAt);

/// <summary>What the screens can send: WhatsApp and e-mail set up, and whether bills and receipts go out by themselves.</summary>
public sealed record MessagingStatus(
    bool WhatsAppReady, bool WhatsAppBillsAutomatic, bool WhatsAppReceiptsAutomatic, bool WhatsAppReminders, bool EmailReady, bool EmailBillsAutomatic);

public interface IWhatsAppSettingsService
{
    Task<WhatsAppSettingsView> GetAsync(CancellationToken cancellationToken);

    Task<Result<WhatsAppSettingsView>> UpdateAsync(UpdateWhatsAppSettingsRequest request, CancellationToken cancellationToken);

    /// <summary>Queues Meta's ready-made "hello_world" template to the number, to check the connection.</summary>
    Task<Result<WhatsAppStatusView>> SendTestAsync(SendWhatsAppRequest request, CancellationToken cancellationToken);
}

/// <summary>WhatsApp messages to customers: a bill, a due reminder, and what was sent for a bill.</summary>
public interface ICustomerWhatsAppService
{
    Task<MessagingStatus> StatusAsync(CancellationToken cancellationToken);

    Task<Result<WhatsAppStatusView>> SendInvoiceAsync(Guid invoiceId, SendWhatsAppRequest request, CancellationToken cancellationToken);

    Task<Result<IReadOnlyList<WhatsAppStatusView>>> ListInvoiceAsync(Guid invoiceId, CancellationToken cancellationToken);

    Task<Result<WhatsAppStatusView>> SendDueReminderAsync(Guid customerId, SendWhatsAppRequest request, CancellationToken cancellationToken);
}
