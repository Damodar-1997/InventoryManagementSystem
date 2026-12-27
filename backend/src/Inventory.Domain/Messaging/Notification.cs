using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Messaging;

/// <summary>Notification types; each can be switched off in the business's notification settings.</summary>
public static class NotificationTypes
{
    public const string NewBill = "new_bill";
    public const string BillCancelled = "bill_cancelled";
    public const string PaymentReceived = "payment_received";
    public const string LowStock = "low_stock";
    public const string OutOfStock = "out_of_stock";
    public const string DailySummary = "daily_summary";
    public const string StockMismatch = "stock_mismatch";
    public const string EmailFailed = "email_failed";
    public const string WhatsAppFailed = "whatsapp_failed";
    public const string SyncConflict = "sync_conflict";
    public const string PasswordHelp = "password_help";

    public static IReadOnlyList<string> All { get; } = [NewBill, BillCancelled, PaymentReceived, LowStock, OutOfStock, DailySummary, StockMismatch, EmailFailed, WhatsAppFailed, SyncConflict, PasswordHelp];
}

public static class NotificationSeverities
{
    public const string Info = "info";
    public const string Warning = "warning";
    public const string Critical = "critical";

    public static IReadOnlyList<string> All { get; } = [Info, Warning, Critical];
}

/// <summary>
/// An in-app notification for one user (sys.notifications), written in the same transaction as the business change
/// that raised it. Only its read time ever changes.
/// </summary>
public sealed class Notification : ITenantOwned
{
    public const int MaxTitle = 200;
    public const int MaxBody = 1000;

    private Notification()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid UserId { get; private set; }

    public Guid? BranchId { get; private set; }

    public string Type { get; private set; } = null!;

    public string Severity { get; private set; } = null!;

    public string Title { get; private set; } = null!;

    public string Body { get; private set; } = null!;

    /// <summary>What the notification is about, for the link on screen (sales_invoice, product, sales_payment…).</summary>
    public string? EntityType { get; private set; }

    public Guid? EntityId { get; private set; }

    /// <summary>Stops the same alert being raised again while an unread one exists (low stock of a product, a day's summary).</summary>
    public string? DedupeKey { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public DateTimeOffset? ReadAt { get; private set; }

    public static Notification Create(
        Guid userId, Guid? branchId, string type, string severity, string title, string body, string? entityType, Guid? entityId, string? dedupeKey, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        UserId = userId,
        BranchId = branchId,
        Type = type,
        Severity = severity,
        Title = Cut(title, MaxTitle),
        Body = Cut(body, MaxBody),
        EntityType = entityType,
        EntityId = entityId,
        DedupeKey = dedupeKey,
        CreatedAt = now,
    };

    public void MarkRead(DateTimeOffset now) => ReadAt ??= now;

    private static string Cut(string value, int max) => value.Length <= max ? value : value[..(max - 1)] + "…";
}
