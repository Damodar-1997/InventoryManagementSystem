using Inventory.Shared;

namespace Inventory.Domain.Features;

/// <summary>A row of platform.features, kept in sync with <see cref="FeatureCatalog"/> at startup.</summary>
public sealed class Feature
{
    private Feature()
    {
    }

    public Guid Id { get; private set; }

    public string Code { get; private set; } = null!;

    public string Name { get; private set; } = null!;

    public string? Description { get; private set; }

    public string Module { get; private set; } = null!;

    public bool IsCore { get; private set; }

    public int SortOrder { get; private set; }

    public bool IsActive { get; private set; } = true;

    public static Feature Create(FeatureDefinition definition)
    {
        ArgumentNullException.ThrowIfNull(definition);
        var feature = new Feature { Id = Ids.New(), Code = definition.Code };
        feature.SyncWith(definition);
        return feature;
    }

    public void SyncWith(FeatureDefinition definition)
    {
        ArgumentNullException.ThrowIfNull(definition);
        Name = definition.Name;
        Description = definition.Description;
        Module = definition.Module;
        IsCore = definition.IsCore;
        SortOrder = definition.SortOrder;
        IsActive = true;
    }

    public void Retire() => IsActive = false;
}

/// <summary>A row of platform.feature_dependencies (mirror of <see cref="FeatureDefinition.RequiresAll"/>).</summary>
public sealed class FeatureDependency
{
    private FeatureDependency()
    {
    }

    public Guid Id { get; private set; }

    public Guid FeatureId { get; private set; }

    public short GroupNo { get; private set; }

    public Guid RequiredFeatureId { get; private set; }

    public static FeatureDependency Create(Guid featureId, short groupNo, Guid requiredFeatureId) => new()
    {
        Id = Ids.New(),
        FeatureId = featureId,
        GroupNo = groupNo,
        RequiredFeatureId = requiredFeatureId,
    };
}

/// <summary>A package of features (platform.feature_plans). One plan is the default for new tenants.</summary>
public sealed class FeaturePlan
{
    private FeaturePlan()
    {
    }

    public Guid Id { get; private set; }

    public string Code { get; private set; } = null!;

    public string Name { get; private set; } = null!;

    public string? Description { get; private set; }

    public bool IsDefault { get; private set; }

    public bool IsActive { get; private set; } = true;

    public DateTimeOffset CreatedAt { get; private set; }

    public DateTimeOffset? UpdatedAt { get; private set; }

    public static FeaturePlan Create(string code, string name, string? description, bool isDefault, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        Code = code,
        Name = name,
        Description = description,
        IsDefault = isDefault,
        CreatedAt = now,
    };

    public void SetDefault(bool isDefault, DateTimeOffset now)
    {
        IsDefault = isDefault;
        UpdatedAt = now;
    }

    /// <summary>Super Admin edits the plan's name and description (Plans page). The code never changes.</summary>
    public void Rename(string name, string? description, DateTimeOffset now)
    {
        Name = name;
        Description = description;
        UpdatedAt = now;
    }
}

/// <summary>Whether a plan includes a feature (platform.plan_features).</summary>
public sealed class PlanFeature
{
    private PlanFeature()
    {
    }

    public Guid Id { get; private set; }

    public Guid PlanId { get; private set; }

    public Guid FeatureId { get; private set; }

    public bool IsIncluded { get; private set; }

    public static PlanFeature Create(Guid planId, Guid featureId, bool isIncluded) => new()
    {
        Id = Ids.New(),
        PlanId = planId,
        FeatureId = featureId,
        IsIncluded = isIncluded,
    };

    public void SetIncluded(bool isIncluded) => IsIncluded = isIncluded;
}

/// <summary>A tenant's switch for one feature (platform.tenant_features). Only Super Admin changes these.</summary>
public sealed class TenantFeature
{
    private TenantFeature()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid FeatureId { get; private set; }

    public bool IsEnabled { get; private set; }

    /// <summary>JSON limits such as <c>{"maxBranches":3}</c>; enforced by the owning module.</summary>
    public string? Config { get; private set; }

    public DateTimeOffset? EnabledAt { get; private set; }

    public DateTimeOffset ModifiedAt { get; private set; }

    public Guid? ModifiedBy { get; private set; }

    public static TenantFeature Create(Guid tenantId, Guid featureId, bool isEnabled, Guid? by, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        TenantId = tenantId,
        FeatureId = featureId,
        IsEnabled = isEnabled,
        EnabledAt = isEnabled ? now : null,
        ModifiedAt = now,
        ModifiedBy = by,
    };

    /// <summary>Flips the switch. Never touches the module's data: disabling removes access only.</summary>
    public void Set(bool isEnabled, Guid? by, DateTimeOffset now)
    {
        if (isEnabled && !IsEnabled)
        {
            EnabledAt = now;
        }

        IsEnabled = isEnabled;
        ModifiedAt = now;
        ModifiedBy = by;
    }
}

/// <summary>Append-only history of feature switches (platform.tenant_feature_history).</summary>
public sealed class TenantFeatureHistory
{
    private TenantFeatureHistory()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid FeatureId { get; private set; }

    /// <summary>Null when the tenant had no row for this feature before.</summary>
    public bool? PreviousStatus { get; private set; }

    public bool NewStatus { get; private set; }

    public FeatureChangeSource ChangeSource { get; private set; }

    public Guid? ModifiedBy { get; private set; }

    public DateTimeOffset ModifiedAt { get; private set; }

    public string? Remarks { get; private set; }

    public static TenantFeatureHistory Record(
        Guid tenantId, Guid featureId, bool? previous, bool next, FeatureChangeSource source, Guid? by, string? remarks, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        TenantId = tenantId,
        FeatureId = featureId,
        PreviousStatus = previous,
        NewStatus = next,
        ChangeSource = source,
        ModifiedBy = by,
        ModifiedAt = now,
        Remarks = string.IsNullOrWhiteSpace(remarks) ? null : remarks.Trim(),
    };
}
