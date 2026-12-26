using Inventory.Shared;

namespace Inventory.Domain.Audit;

/// <summary>
/// Append-only audit record (sys.audit_logs). <see cref="TenantId"/> null = platform-level action.
/// Recording is always on; the AUDIT_LOGS feature only gates the viewer.
/// </summary>
public sealed class AuditLog
{
    private AuditLog()
    {
    }

    public Guid Id { get; private set; }

    public Guid? TenantId { get; private set; }

    public Guid? UserId { get; private set; }

    /// <summary>"super_admin" when platform staff acted on a tenant's data.</summary>
    public string? ActingAs { get; private set; }

    public string Action { get; private set; } = null!;

    public string? EntityType { get; private set; }

    public Guid? EntityId { get; private set; }

    /// <summary>JSON snapshot before the change.</summary>
    public string? OldValues { get; private set; }

    /// <summary>JSON snapshot after the change.</summary>
    public string? NewValues { get; private set; }

    public string? IpAddress { get; private set; }

    public string? UserAgent { get; private set; }

    public string? CorrelationId { get; private set; }

    public DateTimeOffset OccurredAt { get; private set; }

    public static AuditLog Create(
        Guid? tenantId,
        Guid? userId,
        string? actingAs,
        string action,
        string? entityType,
        Guid? entityId,
        string? oldValues,
        string? newValues,
        string? ipAddress,
        string? userAgent,
        string? correlationId,
        DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        TenantId = tenantId,
        UserId = userId,
        ActingAs = actingAs,
        Action = action,
        EntityType = entityType,
        EntityId = entityId,
        OldValues = oldValues,
        NewValues = newValues,
        IpAddress = ipAddress,
        UserAgent = userAgent is { Length: > 400 } ? userAgent[..400] : userAgent,
        CorrelationId = correlationId,
        OccurredAt = now,
    };
}
