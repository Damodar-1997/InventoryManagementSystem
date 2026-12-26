using Inventory.Shared.Paging;

namespace Inventory.Application.Audit;

public sealed record AuditLogQuery(
    DateTimeOffset? From,
    DateTimeOffset? To,
    string? Action,
    string? EntityType,
    Guid? EntityId,
    Guid? UserId,
    int? Page,
    int? PageSize);

public sealed record AuditLogItem(
    Guid Id,
    DateTimeOffset OccurredAt,
    Guid? TenantId,
    Guid? UserId,
    string? UserName,
    string? ActingAs,
    string Action,
    string? EntityType,
    Guid? EntityId,
    string? OldValues,
    string? NewValues,
    string? IpAddress,
    string? CorrelationId);

/// <summary>Reads the append-only audit log. Tenant users see only their tenant; Super Admins pass the tenant explicitly or none.</summary>
public interface IAuditQueryService
{
    /// <summary>The current tenant's log.</summary>
    Task<PagedResult<AuditLogItem>> ListOwnAsync(AuditLogQuery query, CancellationToken cancellationToken);

    /// <summary>Platform view; <paramref name="tenantId"/> null = every tenant and platform actions.</summary>
    Task<PagedResult<AuditLogItem>> ListPlatformAsync(Guid? tenantId, AuditLogQuery query, CancellationToken cancellationToken);
}
