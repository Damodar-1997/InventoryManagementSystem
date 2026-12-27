using Inventory.Shared.Paging;
using Inventory.Shared.Results;

namespace Inventory.Application.Features;

/// <summary>
/// Answers "can this business use the module?" (docs/design/03 §4.3). A feature is effective only if it is switched
/// on and every dependency group has an effective member, so a hand-edited row cannot unlock a feature.
/// Used by the endpoint gate and by handlers whose side effects belong to another module.
/// </summary>
public interface IFeatureGate
{
    Task<IReadOnlySet<string>> GetEffectiveAsync(Guid tenantId, CancellationToken cancellationToken);

    /// <summary>For the current tenant. Platform users have no tenant, so this is false for them.</summary>
    Task<bool> IsEnabledAsync(string featureCode, CancellationToken cancellationToken);

    /// <summary>403 <c>feature_disabled</c> unless the feature is effective for the current tenant.</summary>
    Task<Result> EnsureAsync(string featureCode, CancellationToken cancellationToken);

    void Invalidate(Guid tenantId);
}

public sealed record FeatureCatalogItem(
    string Code,
    string Name,
    string Module,
    string? Description,
    bool IsCore,
    int SortOrder,
    IReadOnlyList<IReadOnlyList<string>> RequiresAll);

/// <summary>One row of the Super Admin Features tab.</summary>
public sealed record TenantFeatureView(
    string Code,
    string Name,
    string Module,
    string? Description,
    bool IsCore,
    bool IsSwitchedOn,
    bool IsEffective,
    IReadOnlyList<IReadOnlyList<string>> RequiresAll,
    IReadOnlyList<IReadOnlyList<string>> UnmetGroups,
    IReadOnlyList<string> EnabledDependents,
    DateTimeOffset? ModifiedAt);

public sealed record TenantFeaturesView(Guid TenantId, long ContextVersion, IReadOnlyList<TenantFeatureView> Features);

public sealed record FeatureChangeRequest(bool Enable, bool AutoEnableDependencies = false, bool CascadeDisable = false, string? Remarks = null);

public sealed record AppliedFeatureChange(string Code, bool Enabled, string Source);

public sealed record FeatureChangeResult(IReadOnlyList<AppliedFeatureChange> Changes, long ContextVersion);

public sealed record FeatureHistoryItem(
    Guid Id,
    string FeatureCode,
    string FeatureName,
    bool? PreviousStatus,
    bool NewStatus,
    string Source,
    Guid? ModifiedBy,
    string? ModifiedByName,
    DateTimeOffset ModifiedAt,
    string? Remarks);

/// <summary>A plan with the features it includes and how many businesses are on it.</summary>
public sealed record PlanView(Guid Id, string Code, string Name, string? Description, bool IsDefault, IReadOnlyList<string> Features, int TenantCount = 0);

/// <summary>
/// Create or edit a plan (Plans page). <see cref="Code"/> is used only when creating. Core features are always included;
/// every feature's requirements must be in the list too. Editing a plan does not change businesses already on it until
/// the plan is applied to them again.
/// </summary>
public sealed record SavePlanRequest(string? Code, string Name, string? Description, bool IsDefault, IReadOnlyList<string>? Features);

/// <summary>Super Admin feature management (docs/design/03 §4.2). Every change is one transaction with history and audit.</summary>
public interface IFeatureManagementService
{
    IReadOnlyList<FeatureCatalogItem> GetCatalog();

    Task<IReadOnlyList<PlanView>> ListPlansAsync(CancellationToken cancellationToken);

    Task<Result<PlanView>> CreatePlanAsync(SavePlanRequest request, CancellationToken cancellationToken);

    Task<Result<PlanView>> UpdatePlanAsync(string planCode, SavePlanRequest request, CancellationToken cancellationToken);

    Task<Result<TenantFeaturesView>> GetTenantFeaturesAsync(Guid tenantId, CancellationToken cancellationToken);

    Task<Result<FeatureChangeResult>> ChangeAsync(Guid tenantId, string featureCode, FeatureChangeRequest request, CancellationToken cancellationToken);

    /// <summary>Makes the tenant's switches match the plan (history source <c>plan</c>) and records the plan on the tenant.</summary>
    Task<Result<FeatureChangeResult>> ApplyPlanAsync(Guid tenantId, string planCode, string? remarks, CancellationToken cancellationToken);

    Task<Result<PagedResult<FeatureHistoryItem>>> GetHistoryAsync(Guid tenantId, string? featureCode, PageRequest page, CancellationToken cancellationToken);
}
