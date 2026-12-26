using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Tenancy;

/// <summary>A shop or office of the business (org.branches). Every tenant starts with one default branch.</summary>
public sealed class Branch : ITenantOwned, IAuditable
{
    private Branch()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public string Code { get; private set; } = null!;

    public string Name { get; private set; } = null!;

    public string? Gstin { get; private set; }

    public string? StateCode { get; private set; }

    public string? AddressLine1 { get; private set; }

    public string? AddressLine2 { get; private set; }

    public string? City { get; private set; }

    public string? PostalCode { get; private set; }

    public string? Phone { get; private set; }

    public bool IsDefault { get; private set; }

    public bool IsActive { get; private set; } = true;

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public DateTimeOffset? UpdatedAt { get; private set; }

    public Guid? UpdatedBy { get; private set; }

    /// <summary>
    /// Creates a branch for <paramref name="tenantId"/>. Only tenant provisioning passes the id explicitly; for normal
    /// requests persistence verifies it equals the authenticated tenant.
    /// </summary>
    public static Branch Create(Guid tenantId, string code, string name, bool isDefault, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        TenantId = tenantId,
        Code = code.Trim().ToUpperInvariant(),
        Name = name.Trim(),
        IsDefault = isDefault,
        CreatedAt = now,
    };

    public void Rename(string name) => Name = name.Trim();

    public void SetAddress(string? line1, string? line2, string? city, string? postalCode, string? phone, string? stateCode)
    {
        AddressLine1 = line1;
        AddressLine2 = line2;
        City = city;
        PostalCode = postalCode;
        Phone = phone;
        StateCode = stateCode;
    }
}

/// <summary>A stock location inside a branch (org.warehouses). Every branch starts with one default warehouse.</summary>
public sealed class Warehouse : ITenantOwned, IAuditable
{
    private Warehouse()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid BranchId { get; private set; }

    public string Code { get; private set; } = null!;

    public string Name { get; private set; } = null!;

    public bool IsDefault { get; private set; }

    public bool IsActive { get; private set; } = true;

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public DateTimeOffset? UpdatedAt { get; private set; }

    public Guid? UpdatedBy { get; private set; }

    public static Warehouse Create(Branch branch, string code, string name, bool isDefault, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(branch);
        return new Warehouse
        {
            Id = Ids.New(now),
            TenantId = branch.TenantId,
            BranchId = branch.Id,
            Code = code.Trim().ToUpperInvariant(),
            Name = name.Trim(),
            IsDefault = isDefault,
            CreatedAt = now,
        };
    }
}

/// <summary>A typed per-tenant setting (platform.tenant_settings); <see cref="Value"/> is JSON.</summary>
public sealed class TenantSetting
{
    private TenantSetting()
    {
    }

    public Guid TenantId { get; private set; }

    public string Key { get; private set; } = null!;

    public string Value { get; private set; } = null!;

    public DateTimeOffset UpdatedAt { get; private set; }

    public Guid? UpdatedBy { get; private set; }

    public static TenantSetting Create(Guid tenantId, string key, string jsonValue, Guid? by, DateTimeOffset now) => new()
    {
        TenantId = tenantId,
        Key = key,
        Value = jsonValue,
        UpdatedBy = by,
        UpdatedAt = now,
    };

    public void Update(string jsonValue, Guid? by, DateTimeOffset now)
    {
        Value = jsonValue;
        UpdatedBy = by;
        UpdatedAt = now;
    }
}
