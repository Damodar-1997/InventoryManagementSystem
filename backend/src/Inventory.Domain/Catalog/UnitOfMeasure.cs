using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Catalog;

/// <summary>
/// A unit of measure (catalog.units): PCS, BOX, KG and so on. Every tenant starts with <see cref="DefaultUnits"/> and
/// can add its own. Units are deactivated, never deleted, because products and stock history refer to them.
/// </summary>
public sealed class UnitOfMeasure : ITenantOwned
{
    public const int CodeMaxLength = 10;
    public const int NameMaxLength = 50;
    public const int MaxDecimalPlaces = 3;

    private UnitOfMeasure()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    /// <summary>Short code printed on documents, e.g. PCS. Fixed once created.</summary>
    public string Code { get; private set; } = null!;

    public string Name { get; private set; } = null!;

    /// <summary>How many decimals a quantity may have: 0 for pieces, 3 for kilograms.</summary>
    public short DecimalPlaces { get; private set; }

    /// <summary>GST Unit Quantity Code (NOS, KGS, …) used in GST returns.</summary>
    public string? UqcCode { get; private set; }

    /// <summary>Seeded for every tenant; its code cannot change.</summary>
    public bool IsSystem { get; private set; }

    public bool IsActive { get; private set; } = true;

    /// <summary>Trims and upper-cases a unit code; null when it is not 1–10 letters or digits.</summary>
    public static string? NormalizeCode(string? code)
    {
        var value = code?.Trim().ToUpperInvariant();
        return value is { Length: > 0 and <= CodeMaxLength } && value.All(char.IsAsciiLetterOrDigit) ? value : null;
    }

    /// <summary>Trims and upper-cases a UQC; null when empty. Valid codes are 3 letters.</summary>
    public static string? NormalizeUqc(string? uqc)
    {
        var value = uqc?.Trim().ToUpperInvariant();
        return string.IsNullOrEmpty(value) ? null : value;
    }

    public static bool IsValidUqc(string? uqc) => uqc is null || (uqc.Length == 3 && uqc.All(char.IsAsciiLetterUpper));

    public static UnitOfMeasure Create(string code, string name, short decimalPlaces, string? uqcCode, bool isSystem, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        Code = code,
        Name = name.Trim(),
        DecimalPlaces = decimalPlaces,
        UqcCode = uqcCode,
        IsSystem = isSystem,
    };

    /// <summary>Creates a seeded unit for <paramref name="tenantId"/> (tenant provisioning only).</summary>
    public static UnitOfMeasure CreateSystem(Guid tenantId, DefaultUnit unit, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(unit);
        var created = Create(unit.Code, unit.Name, unit.DecimalPlaces, unit.UqcCode, isSystem: true, now);
        created.TenantId = tenantId;
        return created;
    }

    public void Update(string name, short decimalPlaces, string? uqcCode)
    {
        Name = name.Trim();
        DecimalPlaces = decimalPlaces;
        UqcCode = uqcCode;
    }

    public void SetActive(bool active) => IsActive = active;
}

/// <summary>A unit every tenant starts with.</summary>
public sealed record DefaultUnit(string Code, string Name, short DecimalPlaces, string UqcCode);

/// <summary>The units in the brief (pieces, boxes, packets, kg, g, litres, metres, dozens) plus a few common ones.</summary>
public static class DefaultUnits
{
    public static readonly IReadOnlyList<DefaultUnit> All =
    [
        new("PCS", "Pieces", 0, "NOS"),
        new("BOX", "Boxes", 0, "BOX"),
        new("PKT", "Packets", 0, "PAC"),
        new("KG", "Kilograms", 3, "KGS"),
        new("G", "Grams", 3, "GMS"),
        new("L", "Litres", 3, "LTR"),
        new("ML", "Millilitres", 3, "MLT"),
        new("M", "Metres", 3, "MTR"),
        new("DOZ", "Dozens", 0, "DOZ"),
        new("SET", "Sets", 0, "SET"),
        new("PAIR", "Pairs", 0, "PRS"),
        new("BTL", "Bottles", 0, "BTL"),
    ];
}
