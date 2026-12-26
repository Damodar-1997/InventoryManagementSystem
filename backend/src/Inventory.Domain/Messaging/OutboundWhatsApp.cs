using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Messaging;

/// <summary>
/// A WhatsApp message waiting to go to a customer through the business's own WhatsApp Business number (Meta Cloud API,
/// sys.outbound_whatsapp). Business-started WhatsApp messages must use a template the business had approved by Meta, so
/// a row holds the template and its filled-in values, taken when it was queued (a receipt keeps the balance of that
/// moment). Written in the request's transaction; a background worker sends it and retries like e-mail.
/// </summary>
public sealed class OutboundWhatsApp : ITenantOwned
{
    public const int MaxAttempts = 5;
    public const string InvoiceKind = "invoice";
    public const string ReceiptKind = "receipt";
    public const string ReminderKind = "reminder";
    public const string TestKind = "test";

    public static IReadOnlyList<string> Kinds { get; } = [InvoiceKind, ReceiptKind, ReminderKind, TestKind];

    private static readonly TimeSpan[] Backoff = [TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(15), TimeSpan.FromHours(1)];

    private OutboundWhatsApp()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public string Kind { get; private set; } = null!;

    /// <summary>91 and the ten-digit mobile number.</summary>
    public string ToNumber { get; private set; } = null!;

    public string? ToName { get; private set; }

    public string TemplateName { get; private set; } = null!;

    public string LanguageCode { get; private set; } = null!;

    /// <summary>The template's {{1}}, {{2}}… values, in order.</summary>
    public IReadOnlyList<string> Parameters { get; private set; } = [];

    public string? EntityType { get; private set; }

    public Guid? EntityId { get; private set; }

    public string Status { get; private set; } = OutboundEmailStatuses.Pending;

    public int Attempts { get; private set; }

    public DateTimeOffset NextAttemptAt { get; private set; }

    public string? LastError { get; private set; }

    /// <summary>Meta's message id ("wamid…") once accepted.</summary>
    public string? ProviderMessageId { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public DateTimeOffset? SentAt { get; private set; }

    public static OutboundWhatsApp Create(
        string kind, string toNumber, string? toName, string templateName, string languageCode, IReadOnlyList<string> parameters,
        string? entityType, Guid? entityId, Guid? createdBy, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        Kind = kind,
        ToNumber = toNumber,
        ToName = toName,
        TemplateName = templateName,
        LanguageCode = languageCode,
        Parameters = [.. parameters],
        EntityType = entityType,
        EntityId = entityId,
        CreatedBy = createdBy,
        CreatedAt = now,
        NextAttemptAt = now,
    };

    public void MarkSent(string? providerMessageId, DateTimeOffset now)
    {
        Attempts++;
        Status = OutboundEmailStatuses.Sent;
        ProviderMessageId = providerMessageId is { Length: > 200 } ? providerMessageId[..200] : providerMessageId;
        SentAt = now;
        LastError = null;
    }

    /// <summary>Records a failed try. <paramref name="permanent"/> (rejected token, unknown template, not on WhatsApp) stops the retries.</summary>
    public void MarkFailed(string error, bool permanent, DateTimeOffset now)
    {
        Attempts++;
        LastError = error.Length <= 1000 ? error : error[..1000];
        if (permanent || Attempts >= MaxAttempts)
        {
            Status = OutboundEmailStatuses.Failed;
            return;
        }

        NextAttemptAt = now + Backoff[Math.Min(Attempts - 1, Backoff.Length - 1)];
    }
}
