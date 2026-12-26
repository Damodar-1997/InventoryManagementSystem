namespace Inventory.Domain.Features;

/// <summary>Why a feature switch changed. Stored in platform.tenant_feature_history.change_source.</summary>
public enum FeatureChangeSource
{
    /// <summary>Super Admin switched this feature directly.</summary>
    Manual,

    /// <summary>A plan was applied to the tenant.</summary>
    Plan,

    /// <summary>Switched as a consequence of another change (dependency enabled or dependent disabled).</summary>
    Cascade,

    /// <summary>Copied from the default plan when the tenant was created.</summary>
    TenantCreated,
}

/// <summary>One switch to flip.</summary>
public sealed record FeatureChange(string Code, bool Enable, FeatureChangeSource Source);

/// <summary>Why a requested change cannot be made as asked.</summary>
public enum FeatureChangeErrorKind
{
    UnknownFeature,
    CoreFeature,

    /// <summary>Enabling needs features that are off; retry with auto-enable to switch them on too.</summary>
    MissingDependencies,

    /// <summary>Disabling would break enabled features; retry with cascade to switch them off too.</summary>
    HasDependents,
}

public sealed record FeatureChangeError(
    FeatureChangeErrorKind Kind,
    string Code,
    IReadOnlyList<IReadOnlyList<string>> MissingGroups,
    IReadOnlyList<string> Dependents);

/// <summary>Result of planning a change: either the switches to flip (possibly none) or an error.</summary>
public sealed record FeatureChangePlan(IReadOnlyList<FeatureChange> Changes, FeatureChangeError? Error)
{
    public bool Succeeded => Error is null;

    internal static FeatureChangePlan Ok(IReadOnlyList<FeatureChange> changes) => new(changes, null);

    internal static FeatureChangePlan Fail(
        FeatureChangeErrorKind kind,
        string code,
        IReadOnlyList<IReadOnlyList<string>>? missing = null,
        IReadOnlyList<string>? dependents = null) =>
        new([], new FeatureChangeError(kind, code, missing ?? [], dependents ?? []));
}
