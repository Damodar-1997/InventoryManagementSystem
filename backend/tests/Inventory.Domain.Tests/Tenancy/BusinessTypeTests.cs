using Inventory.Domain.Catalog;
using Inventory.Domain.Tenancy;

namespace Inventory.Domain.Tests.Tenancy;

public sealed class BusinessTypeTests
{
    private static readonly DateTimeOffset Now = new(2027, 1, 1, 10, 0, 0, TimeSpan.Zero);

    [Theory]
    [InlineData(" Grocery ", "grocery")]
    [InlineData("food", "food")]
    [InlineData("ELECTRICAL", "electrical")]
    [InlineData("general", "general")]
    [InlineData("bakery", null)]
    [InlineData("", null)]
    [InlineData(null, null)]
    public void Normalizes_only_known_types(string? value, string? expected) =>
        BusinessTypes.Normalize(value).ShouldBe(expected);

    [Fact]
    public void A_new_tenant_is_a_general_shop_and_a_change_bumps_the_context_version()
    {
        var tenant = Tenant.Create("RAVI-TRADERS", "Ravi Traders", "Ravi Traders", null, Now);
        tenant.BusinessType.ShouldBe(BusinessTypes.General);
        var version = tenant.ContextVersion;

        tenant.SetBusinessType("electrical").IsSuccess.ShouldBeTrue();
        tenant.BusinessType.ShouldBe("electrical");
        tenant.ContextVersion.ShouldBe(version + 1);

        // The same type again changes nothing.
        tenant.SetBusinessType("Electrical").IsSuccess.ShouldBeTrue();
        tenant.ContextVersion.ShouldBe(version + 1);
    }

    [Fact]
    public void An_unknown_type_is_refused_and_nothing_changes()
    {
        var tenant = Tenant.Create("RAVI-TRADERS", "Ravi Traders", "Ravi Traders", null, Now);
        tenant.SetBusinessType("bakery").IsFailure.ShouldBeTrue();
        tenant.BusinessType.ShouldBe(BusinessTypes.General);
    }

    [Fact]
    public void Each_type_starts_with_valid_units_that_are_not_already_default_and_unique_categories()
    {
        var defaults = DefaultUnits.All.Select(u => u.Code).ToHashSet();
        foreach (var type in BusinessTypes.All)
        {
            var starter = BusinessTypes.StarterOf(type);
            foreach (var unit in starter.Units)
            {
                UnitOfMeasure.NormalizeCode(unit.Code).ShouldBe(unit.Code);
                UnitOfMeasure.IsValidUqc(unit.UqcCode).ShouldBeTrue();
                defaults.ShouldNotContain(unit.Code);
            }

            starter.Categories.Distinct().Count().ShouldBe(starter.Categories.Count);
            starter.Categories.ShouldAllBe(name => Category.ValidateName(name) == null);
        }

        BusinessTypes.StarterOf(BusinessTypes.General).Units.ShouldBeEmpty();
        BusinessTypes.StarterOf(BusinessTypes.General).Categories.ShouldBeEmpty();
    }
}
