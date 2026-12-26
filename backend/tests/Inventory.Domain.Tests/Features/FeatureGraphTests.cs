using Inventory.Domain.Features;
using static Inventory.Domain.Features.FeatureCodes;

namespace Inventory.Domain.Tests.Features;

public sealed class FeatureGraphTests
{
    private static readonly FeatureGraph Graph = FeatureCatalog.Graph;

    [Fact]
    public void Catalogue_is_a_valid_acyclic_graph_with_only_products_as_core()
    {
        Graph.Definitions.Count.ShouldBe(20);
        Graph.Definitions.Where(d => d.IsCore).Select(d => d.Code).ShouldBe([Products]);
    }

    [Fact]
    public void Feature_is_effective_only_when_dependencies_are_effective()
    {
        // EXPIRY needs BATCH_TRACKING, which needs INVENTORY, which needs PRODUCTS.
        Graph.Effective([Products, InventoryManagement, BatchTracking, Expiry]).ShouldContain(Expiry);
        Graph.Effective([Products, BatchTracking, Expiry]).ShouldBe([Products], ignoreOrder: true);
    }

    [Fact]
    public void Or_group_is_satisfied_by_any_member()
    {
        Graph.Effective([Products, Sales, Gst]).ShouldContain(Gst);
        Graph.Effective([Products, Suppliers, Purchases, Gst]).ShouldContain(Gst);
        Graph.Effective([Products, Gst]).ShouldNotContain(Gst);
    }

    [Fact]
    public void Stock_transfer_needs_inventory_and_either_multi_warehouse_or_multi_branch()
    {
        Graph.Effective([Products, InventoryManagement, StockTransfer]).ShouldNotContain(StockTransfer);
        Graph.Effective([Products, InventoryManagement, MultiBranch, StockTransfer]).ShouldContain(StockTransfer);
        Graph.Effective([Products, InventoryManagement, MultiWarehouse, StockTransfer]).ShouldContain(StockTransfer);
    }

    [Fact]
    public void Enable_with_missing_dependency_fails_and_lists_the_missing_groups()
    {
        var plan = Graph.PlanEnable(Purchases, [Products], autoEnableDependencies: false);

        plan.Succeeded.ShouldBeFalse();
        plan.Error!.Kind.ShouldBe(FeatureChangeErrorKind.MissingDependencies);
        plan.Error.MissingGroups.Single().ShouldBe([Suppliers]);
    }

    [Fact]
    public void Enable_with_auto_dependencies_switches_on_the_whole_chain_in_dependency_order()
    {
        var plan = Graph.PlanEnable(Expiry, [Products], autoEnableDependencies: true);

        plan.Succeeded.ShouldBeTrue();
        plan.Changes.Select(c => c.Code).ShouldBe([InventoryManagement, BatchTracking, Expiry]);
        plan.Changes.Single(c => c.Code == Expiry).Source.ShouldBe(FeatureChangeSource.Manual);
        plan.Changes.Where(c => c.Code != Expiry).ShouldAllBe(c => c.Source == FeatureChangeSource.Cascade && c.Enable);
        Graph.Effective([Products, .. plan.Changes.Select(c => c.Code)]).ShouldContain(Expiry);
    }

    [Fact]
    public void Auto_enable_picks_the_first_alternative_of_an_or_group()
    {
        var plan = Graph.PlanEnable(Gst, [Products], autoEnableDependencies: true);

        plan.Changes.Select(c => c.Code).ShouldBe([Sales, Gst]);
    }

    [Fact]
    public void Auto_enable_prefers_an_alternative_that_is_already_switched_on()
    {
        // PURCHASES is on but ineffective (SUPPLIERS off). Enabling GST should fix PURCHASES, not add SALES.
        var plan = Graph.PlanEnable(Gst, [Products, Purchases], autoEnableDependencies: true);

        plan.Changes.Select(c => c.Code).ShouldBe([Suppliers, Gst]);
    }

    [Fact]
    public void Enabling_an_effective_feature_is_a_no_op()
    {
        var plan = Graph.PlanEnable(Sales, [Products, Sales], autoEnableDependencies: false);

        plan.Succeeded.ShouldBeTrue();
        plan.Changes.ShouldBeEmpty();
    }

    [Fact]
    public void Core_feature_cannot_be_disabled()
    {
        var plan = Graph.PlanDisable(Products, [Products], cascadeDisable: true);

        plan.Error!.Kind.ShouldBe(FeatureChangeErrorKind.CoreFeature);
    }

    [Fact]
    public void Disable_with_dependents_fails_and_lists_them()
    {
        var plan = Graph.PlanDisable(InventoryManagement, [Products, InventoryManagement, BatchTracking, Expiry], cascadeDisable: false);

        plan.Error!.Kind.ShouldBe(FeatureChangeErrorKind.HasDependents);
        plan.Error.Dependents.ShouldBe([BatchTracking, Expiry]);
    }

    [Fact]
    public void Cascade_disable_switches_off_dependents_first()
    {
        var plan = Graph.PlanDisable(InventoryManagement, [Products, InventoryManagement, BatchTracking, Expiry], cascadeDisable: true);

        plan.Changes.Select(c => (c.Code, c.Source)).ShouldBe(
        [
            (Expiry, FeatureChangeSource.Cascade),
            (BatchTracking, FeatureChangeSource.Cascade),
            (InventoryManagement, FeatureChangeSource.Manual),
        ]);
        plan.Changes.ShouldAllBe(c => !c.Enable);
    }

    [Fact]
    public void Disabling_one_alternative_keeps_dependents_alive_when_another_alternative_is_on()
    {
        var plan = Graph.PlanDisable(Sales, [Products, Suppliers, Purchases, Sales, Gst], cascadeDisable: false);

        plan.Succeeded.ShouldBeTrue();
        plan.Changes.Select(c => c.Code).ShouldBe([Sales]);
    }

    [Fact]
    public void Unknown_feature_is_reported()
    {
        Graph.PlanEnable("NOPE", [], true).Error!.Kind.ShouldBe(FeatureChangeErrorKind.UnknownFeature);
        Graph.PlanDisable("NOPE", [], true).Error!.Kind.ShouldBe(FeatureChangeErrorKind.UnknownFeature);
    }

    [Fact]
    public void Cycle_is_rejected()
    {
        FeatureDefinition[] definitions =
        [
            new("A", "A", "M", "", false, 1, [["B"]]),
            new("B", "B", "M", "", false, 2, [["A"]]),
        ];

        Should.Throw<ArgumentException>(() => new FeatureGraph(definitions)).Message.ShouldContain("cycle");
    }

    [Fact]
    public void Unknown_dependency_is_rejected()
    {
        FeatureDefinition[] definitions = [new("A", "A", "M", "", false, 1, [["MISSING"]])];

        Should.Throw<ArgumentException>(() => new FeatureGraph(definitions));
    }
}
