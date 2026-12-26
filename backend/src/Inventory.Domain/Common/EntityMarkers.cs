namespace Inventory.Domain.Common;

/// <summary>
/// A row that belongs to one tenant. Persistence stamps <see cref="TenantId"/> from the authenticated context on
/// insert, filters every query by it, refuses to modify another tenant's row, and PostgreSQL RLS enforces it again.
/// </summary>
public interface ITenantOwned
{
    Guid TenantId { get; }
}

/// <summary>Created/updated columns, stamped by persistence from the clock and the current user.</summary>
public interface IAuditable
{
    DateTimeOffset CreatedAt { get; }

    Guid? CreatedBy { get; }

    DateTimeOffset? UpdatedAt { get; }

    Guid? UpdatedBy { get; }
}
