namespace Inventory.Domain.Features;

/// <summary>
/// One feature of the product and what it needs.
/// <see cref="RequiresAll"/> is an AND of OR-groups: every group must have at least one enabled feature.
/// Example: STOCK_TRANSFER requires [[INVENTORY], [MULTI_WAREHOUSE, MULTI_BRANCH]].
/// </summary>
public sealed record FeatureDefinition(
    string Code,
    string Name,
    string Module,
    string Description,
    bool IsCore,
    int SortOrder,
    IReadOnlyList<IReadOnlyList<string>> RequiresAll);
