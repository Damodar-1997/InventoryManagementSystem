using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Sync;

/// <summary>
/// One operation a phone made offline and pushed (sys.sync_transactions, docs/design/05 §4.2): the idempotency record
/// for offline work. Its client transaction id is unique per business, and the payload hash tells a true repeat
/// (same id, same content: answered with the stored result) from a reused id (refused). Every operation ends
/// applied, conflict (a manager decides), or rejected (invalid). A manager's decision on a conflict is kept with it.
/// </summary>
public sealed class SyncOperation : ITenantOwned
{
    public const int ResolutionNotesMaxLength = 500;

    private SyncOperation()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid DeviceId { get; private set; }

    /// <summary>Who made the operation on the phone.</summary>
    public Guid UserId { get; private set; }

    public Guid ClientTransactionId { get; private set; }

    /// <summary><see cref="SyncOperationTypes"/>.</summary>
    public string Operation { get; private set; } = null!;

    /// <summary>The record the operation creates when the phone chose its id: the customer of customer.create.</summary>
    public Guid? SubjectId { get; private set; }

    /// <summary>Order of creation on the phone.</summary>
    public long DeviceSequence { get; private set; }

    /// <summary>The operation as the phone sent it (JSON).</summary>
    public string Payload { get; private set; } = null!;

    /// <summary>SHA-256 of the payload as received.</summary>
    public byte[] PayloadHash { get; private set; } = null!;

    /// <summary><see cref="SyncStatuses"/>.</summary>
    public string Status { get; private set; } = null!;

    /// <summary>Server ids, the invoice number and warnings (JSON).</summary>
    public string? Result { get; private set; }

    /// <summary>What went wrong, for a conflict or a rejection (JSON: type, message, details, blockedBy).</summary>
    public string? Conflict { get; private set; }

    /// <summary><see cref="SyncConflictTypes"/>, for the list and filters.</summary>
    public string? ConflictType { get; private set; }

    public int Attempts { get; private set; }

    public DateTimeOffset DeviceCreatedAt { get; private set; }

    public DateTimeOffset ReceivedAt { get; private set; }

    public DateTimeOffset? ProcessedAt { get; private set; }

    public DateTimeOffset? ResolvedAt { get; private set; }

    public Guid? ResolvedBy { get; private set; }

    /// <summary><see cref="SyncResolutions"/>.</summary>
    public string? Resolution { get; private set; }

    public string? ResolutionNotes { get; private set; }

    public bool IsOpenConflict => Status == SyncStatuses.Conflict;

    public static SyncOperation Receive(
        Guid deviceId, Guid userId, Guid clientTransactionId, string operation, long deviceSequence, string payload, byte[] payloadHash,
        Guid? subjectId, DateTimeOffset deviceCreatedAt, DateTimeOffset now) => new()
        {
            SubjectId = subjectId,
            Id = Ids.New(now),
            DeviceId = deviceId,
            UserId = userId,
            ClientTransactionId = clientTransactionId,
            Operation = operation,
            DeviceSequence = deviceSequence,
            Payload = payload,
            PayloadHash = payloadHash,
            Status = SyncStatuses.Received,
            Attempts = 1,
            DeviceCreatedAt = deviceCreatedAt,
            ReceivedAt = now,
        };

    public void Applied(string result, DateTimeOffset now)
    {
        Status = SyncStatuses.Applied;
        Result = result;
        Conflict = null;
        ConflictType = null;
        ProcessedAt = now;
    }

    public void Conflicted(string type, string conflict, DateTimeOffset now)
    {
        Status = SyncStatuses.Conflict;
        ConflictType = type;
        Conflict = conflict;
        ProcessedAt = now;
    }

    public void Rejected(string type, string conflict, DateTimeOffset now)
    {
        Status = SyncStatuses.Rejected;
        ConflictType = type;
        Conflict = conflict;
        ProcessedAt = now;
    }

    /// <summary>The phone sent it again (an answer was lost); counted, the stored outcome stands.</summary>
    public void Repeated() => Attempts++;

    /// <summary>A manager accepted the conflict: it was posted (with their override) and the result is kept.</summary>
    public void AcceptedBy(Guid by, string result, string? notes, DateTimeOffset now)
    {
        Status = SyncStatuses.Resolved;
        Resolution = SyncResolutions.Accepted;
        Result = result;
        ResolvedBy = by;
        ResolvedAt = now;
        ResolutionNotes = notes;
    }

    /// <summary>A manager refused the conflict: nothing is posted; the phone shows the reason.</summary>
    public void RejectedBy(Guid by, string? notes, DateTimeOffset now)
    {
        Status = SyncStatuses.Resolved;
        Resolution = SyncResolutions.Rejected;
        ResolvedBy = by;
        ResolvedAt = now;
        ResolutionNotes = notes;
    }
}

public static class SyncOperationTypes
{
    public const string CustomerCreate = "customer.create";
    public const string SalesInvoiceCreate = "sales_invoice.create";
    public const string SalesPaymentCreate = "sales_payment.create";

    public static IReadOnlyList<string> All { get; } = [CustomerCreate, SalesInvoiceCreate, SalesPaymentCreate];
}

public static class SyncStatuses
{
    public const string Received = "received";
    public const string Applied = "applied";
    public const string Duplicate = "duplicate";
    public const string Conflict = "conflict";
    public const string Rejected = "rejected";
    public const string Resolved = "resolved";

    public static IReadOnlyList<string> All { get; } = [Received, Applied, Duplicate, Conflict, Rejected, Resolved];
}

/// <summary>Why an offline operation was held for a manager (conflict) or refused (rejected).</summary>
public static class SyncConflictTypes
{
    public const string InsufficientStock = "insufficient_stock";
    public const string CreditLimit = "credit_limit";
    public const string PriceOrDiscount = "price_or_discount";
    public const string NumberTaken = "number_taken";
    public const string FeatureOff = "feature_off";
    public const string NoPermission = "no_permission";
    public const string DeviceRevoked = "device_revoked";
    public const string Blocked = "blocked";
    public const string Invalid = "invalid";
    public const string ReusedId = "reused_id";

    public static IReadOnlyList<string> All { get; } =
        [InsufficientStock, CreditLimit, PriceOrDiscount, NumberTaken, FeatureOff, NoPermission, DeviceRevoked, Blocked, Invalid, ReusedId];
}

public static class SyncResolutions
{
    public const string Accepted = "accepted";
    public const string Rejected = "rejected";

    public static IReadOnlyList<string> All { get; } = [Accepted, Rejected];
}
