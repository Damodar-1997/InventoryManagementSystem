using Inventory.Domain.Billing;
using Inventory.Infrastructure.Persistence.Configurations;

namespace Inventory.Infrastructure.Billing;

/// <summary>Billing enums as the API spells them (the same snake_case as the database).</summary>
internal static class BillingNames
{
    public static string Of<TEnum>(TEnum value)
        where TEnum : struct, Enum => SnakeCase.ToDb(value);

    public static CustomerType? CustomerTypeOf(string? value) => Parse<CustomerType>(value);

    public static TEnum? Parse<TEnum>(string? value)
        where TEnum : struct, Enum
    {
        var text = value?.Trim().ToLowerInvariant();
        return Enum.GetValues<TEnum>().Cast<TEnum?>().FirstOrDefault(e => SnakeCase.ToDb(e!.Value) == text);
    }
}
