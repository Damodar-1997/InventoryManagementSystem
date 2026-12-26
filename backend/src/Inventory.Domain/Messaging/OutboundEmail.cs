using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Messaging;

public static class OutboundEmailStatuses
{
    public const string Pending = "pending";
    public const string Sent = "sent";
    public const string Failed = "failed";

    public static IReadOnlyList<string> All { get; } = [Pending, Sent, Failed];
}

/// <summary>
/// An e-mail waiting to go out through the business's own mailbox (sys.outbound_emails). Written in the request; a
/// background worker sends it, so a slow or broken mail server never holds up a bill. Retried a few times with a
/// growing wait, then marked failed with the server's message.
/// </summary>
public sealed class OutboundEmail : ITenantOwned
{
    public const int MaxAttempts = 5;
    public const string InvoiceKind = "invoice";
    public const string TestKind = "test";

    private static readonly TimeSpan[] Backoff = [TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(15), TimeSpan.FromHours(1)];

    private OutboundEmail()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public string Kind { get; private set; } = null!;

    public string ToAddress { get; private set; } = null!;

    public string? ToName { get; private set; }

    /// <summary>Null for a bill: it is drawn from the invoice when sent.</summary>
    public string? Subject { get; private set; }

    public string? HtmlBody { get; private set; }

    public string? TextBody { get; private set; }

    public string? EntityType { get; private set; }

    public Guid? EntityId { get; private set; }

    public string Status { get; private set; } = OutboundEmailStatuses.Pending;

    public int Attempts { get; private set; }

    public DateTimeOffset NextAttemptAt { get; private set; }

    public string? LastError { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public DateTimeOffset? SentAt { get; private set; }

    public static OutboundEmail Create(
        string kind, string toAddress, string? toName, string? subject, string? htmlBody, string? textBody, string? entityType, Guid? entityId, Guid? createdBy, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        Kind = kind,
        ToAddress = toAddress,
        ToName = toName,
        Subject = subject,
        HtmlBody = htmlBody,
        TextBody = textBody,
        EntityType = entityType,
        EntityId = entityId,
        CreatedBy = createdBy,
        CreatedAt = now,
        NextAttemptAt = now,
    };

    public void MarkSent(DateTimeOffset now)
    {
        Attempts++;
        Status = OutboundEmailStatuses.Sent;
        SentAt = now;
        LastError = null;
    }

    /// <summary>Records a failed try. <paramref name="permanent"/> (no mail settings, bad address) stops the retries.</summary>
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
