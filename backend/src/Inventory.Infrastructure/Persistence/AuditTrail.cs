using System.Text.Json;
using Inventory.Application.Abstractions;
using Inventory.Domain.Audit;
using Inventory.Shared;

namespace Inventory.Infrastructure.Persistence;

/// <summary>Adds audit rows to the current DbContext so they commit atomically with the change.</summary>
internal sealed class AuditTrail(InventoryDbContext db, ITenantContext context, IClock clock) : IAuditTrail
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public void Record(
        string action,
        string? entityType = null,
        Guid? entityId = null,
        object? oldValues = null,
        object? newValues = null,
        Guid? tenantId = null,
        Guid? userId = null)
    {
        var targetTenant = tenantId ?? context.TenantId;
        db.AuditLogSet.Add(AuditLog.Create(
            targetTenant,
            userId ?? context.UserId,
            actingAs: context.IsPlatformAdmin && targetTenant.HasValue ? "super_admin" : null,
            action,
            entityType,
            entityId,
            Serialize(oldValues),
            Serialize(newValues),
            context.IpAddress,
            context.UserAgent,
            context.CorrelationId,
            clock.UtcNow));
    }

    private static string? Serialize(object? value) => value is null ? null : JsonSerializer.Serialize(value, Json);
}
