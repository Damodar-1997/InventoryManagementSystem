using Inventory.Domain.Catalog;

namespace Inventory.Domain.Tenancy;

/// <summary>
/// The kind of business (ADR 0032): general, grocery, food or electrical. Every business keeps the same data; the type
/// changes some words on the screens (the clients do that) and what a new business starts with. Only the Super Admin
/// sets it. Keep this list the same as packages/shared/src/business.ts.
/// </summary>
public static class BusinessTypes
{
    public const string General = "general";
    public const string Grocery = "grocery";
    public const string Food = "food";
    public const string Electrical = "electrical";

    public static IReadOnlyList<string> All { get; } = [General, Grocery, Food, Electrical];

    /// <summary>Trims and lower-cases a type; null when it is not one of <see cref="All"/>.</summary>
    public static string? Normalize(string? value)
    {
        var type = value?.Trim().ToLowerInvariant();
        return type is not null && All.Contains(type) ? type : null;
    }

    /// <summary>What a business of this type starts with: extra units, and categories for a business that has none.</summary>
    public static BusinessStarter StarterOf(string type) => type switch
    {
        Grocery => new(
            [new("BAG", "Bags", 0, "BAG")],
            ["Rice & grains", "Dals & pulses", "Oils & ghee", "Spices & masala", "Snacks & biscuits", "Tea, coffee & drinks", "Dairy & eggs", "Soaps & cleaning", "Personal care"]),
        Food => new(
            [new("PLT", "Plates", 0, "NOS")],
            ["Starters", "Main course", "Rice & biryani", "Breads", "Snacks", "Sweets & desserts", "Bakery", "Drinks"]),
        Electrical => new(
            [new("COIL", "Coils", 0, "NOS"), new("ROLL", "Rolls", 0, "ROL"), new("BDL", "Bundles", 0, "BDL")],
            ["Wires & cables", "Switches & sockets", "Lights & LED", "Fans", "MCB & distribution boards", "Pipes & conduits", "Fittings & accessories", "Tools"]),
        _ => new([], []),
    };
}

/// <summary>Units and categories a business type starts with.</summary>
public sealed record BusinessStarter(IReadOnlyList<DefaultUnit> Units, IReadOnlyList<string> Categories);
