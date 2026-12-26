using Inventory.Domain.Tax;
using Inventory.Domain.Tenancy;

namespace Inventory.Domain.Tests.Tenancy;

public sealed class TenancyRulesTests
{
    [Theory]
    [InlineData(TenantStatus.Pending, TenantStatus.Active, true)]
    [InlineData(TenantStatus.Active, TenantStatus.Suspended, true)]
    [InlineData(TenantStatus.Suspended, TenantStatus.Active, true)]
    [InlineData(TenantStatus.Suspended, TenantStatus.Deactivated, true)]
    [InlineData(TenantStatus.Deactivated, TenantStatus.Active, false)]
    [InlineData(TenantStatus.Pending, TenantStatus.Suspended, false)]
    [InlineData(TenantStatus.Active, TenantStatus.Active, false)]
    public void Lifecycle_transitions(TenantStatus from, TenantStatus to, bool allowed) =>
        TenantLifecycle.CanTransition(from, to).ShouldBe(allowed);

    [Fact]
    public void Only_active_tenants_have_access()
    {
        Enum.GetValues<TenantStatus>().Where(TenantLifecycle.AllowsAccess).ShouldBe([TenantStatus.Active]);
    }

    [Fact]
    public void Status_round_trips_through_database_values()
    {
        foreach (var status in Enum.GetValues<TenantStatus>())
        {
            TenantLifecycle.FromDbValue(TenantLifecycle.ToDbValue(status)).ShouldBe(status);
        }
    }

    [Theory]
    [InlineData(" sharma-traders ", "SHARMA-TRADERS")]
    [InlineData("ABC", "ABC")]
    [InlineData("AB", null)]
    [InlineData("1SHOP", null)]
    [InlineData("SHOP-", null)]
    [InlineData("SH--OP", null)]
    [InlineData("SHOP CODE", null)]
    [InlineData("", null)]
    public void Tenant_code_is_normalized_or_rejected(string input, string? expected) =>
        TenantCode.Normalize(input).ShouldBe(expected);

    [Theory]
    [InlineData("27AAPFU0939F1ZV")]
    [InlineData("29AAGCB7383J1Z4")]
    public void Valid_gstin_passes_checksum(string gstin) => Gstin.IsValid(gstin).ShouldBeTrue();

    [Theory]
    [InlineData("27AAPFU0939F1ZX")] // wrong check character
    [InlineData("27AAPFU0939F1Z")] // too short
    [InlineData("00AAPFU0939F1ZV")] // no such state
    [InlineData("27aapfu0939f1zv")] // lower case (Normalize upper-cases first)
    public void Invalid_gstin_is_rejected(string gstin) => Gstin.IsValid(gstin).ShouldBeFalse();

    [Fact]
    public void Gstin_normalize_trims_and_uppercases()
    {
        Gstin.Normalize(" 27aapfu0939f1zv ").ShouldBe("27AAPFU0939F1ZV");
        Gstin.StateCode("27AAPFU0939F1ZV").ShouldBe("27");
    }
}
