using Inventory.Application.Abstractions;
using Inventory.Application.Features;
using Inventory.Domain.Features;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Authorization;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Platform;

/// <inheritdoc cref="IFeatureManagementService"/>
/// <remarks>
/// Runs in system scope (Super Admin). Switching a feature only flips <c>tenant_features</c>: no module data is
/// touched, so switching it back on shows all history again (critical test #13).
/// </remarks>
internal sealed partial class FeatureManagementService(
    InventoryDbContext db,
    ITenantContext context,
    IFeatureGate gate,
    ITenantAccessCache tenantAccess,
    IAuditTrail audit,
    IClock clock) : IFeatureManagementService
{
    public IReadOnlyList<FeatureCatalogItem> GetCatalog() =>
        FeatureCatalog.All
            .OrderBy(f => f.SortOrder)
            .Select(f => new FeatureCatalogItem(f.Code, f.Name, f.Module, f.Description, f.IsCore, f.SortOrder, f.RequiresAll))
            .ToList();

    public async Task<IReadOnlyList<PlanView>> ListPlansAsync(CancellationToken cancellationToken)
    {
        var plans = await db.FeaturePlanSet.AsNoTracking().OrderBy(p => p.Code).ToListAsync(cancellationToken).ConfigureAwait(false);
        var included = await db.PlanFeatureSet.AsNoTracking().Where(pf => pf.IsIncluded)
            .Join(db.FeatureSet, pf => pf.FeatureId, f => f.Id, (pf, f) => new { pf.PlanId, f.Code, f.SortOrder })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var tenantCounts = await db.TenantSet.AsNoTracking().Where(t => t.PlanId != null)
            .GroupBy(t => t.PlanId)
            .Select(g => new { PlanId = g.Key, Count = g.Count() })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return plans.Select(p => new PlanView(
                p.Id, p.Code, p.Name, p.Description, p.IsDefault,
                included.Where(i => i.PlanId == p.Id).OrderBy(i => i.SortOrder).Select(i => i.Code).ToList(),
                tenantCounts.Where(c => c.PlanId == p.Id).Sum(c => c.Count)))
            .ToList();
    }

    public async Task<Result<PlanView>> CreatePlanAsync(SavePlanRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var code = (request.Code ?? string.Empty).Trim().ToUpperInvariant();
        if (!PlanCodePattern().IsMatch(code))
        {
            return Error.Validation("Plan code must be 2–30 capital letters, digits or _ and start with a letter.",
                new Dictionary<string, object?> { ["field"] = "code" });
        }

        if (await db.FeaturePlanSet.AnyAsync(p => p.Code == code, cancellationToken).ConfigureAwait(false))
        {
            return Error.Conflict(ErrorCodes.Conflict, "A plan with this code already exists.");
        }

        var checkedRequest = CheckPlan(request);
        if (checkedRequest.IsFailure)
        {
            return checkedRequest.Error!;
        }

        var (name, description, target) = checkedRequest.Value;
        var now = clock.UtcNow;
        var plan = FeaturePlan.Create(code, name, description, isDefault: false, now);
        var features = await db.FeatureSet.ToListAsync(cancellationToken).ConfigureAwait(false);
        await db.InTransactionAsync(async ct =>
        {
            db.FeaturePlanSet.Add(plan);
            foreach (var feature in features)
            {
                db.PlanFeatureSet.Add(PlanFeature.Create(plan.Id, feature.Id, target.Contains(feature.Code)));
            }

            if (request.IsDefault)
            {
                await MakeDefaultAsync(plan, now, ct).ConfigureAwait(false);
            }

            audit.Record(AuditActions.PlanCreated, "plan", plan.Id,
                newValues: new { plan = code, name, isDefault = request.IsDefault, features = target.Order(StringComparer.Ordinal).ToArray() });
            await db.SaveChangesAsync(ct).ConfigureAwait(false);
            return true;
        }, cancellationToken).ConfigureAwait(false);

        return await PlanViewAsync(plan.Code, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<PlanView>> UpdatePlanAsync(string planCode, SavePlanRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var code = (planCode ?? string.Empty).Trim().ToUpperInvariant();
        var plan = await db.FeaturePlanSet.FirstOrDefaultAsync(p => p.Code == code, cancellationToken).ConfigureAwait(false);
        if (plan is null)
        {
            return Error.NotFound("Plan");
        }

        if (plan.IsDefault && !request.IsDefault)
        {
            return Error.Rule(ErrorCodes.ValidationFailed, "One plan must always be the default. Make another plan the default instead.");
        }

        var checkedRequest = CheckPlan(request);
        if (checkedRequest.IsFailure)
        {
            return checkedRequest.Error!;
        }

        var (name, description, target) = checkedRequest.Value;
        var before = await PlanViewAsync(code, cancellationToken).ConfigureAwait(false);
        var now = clock.UtcNow;
        var features = await db.FeatureSet.ToListAsync(cancellationToken).ConfigureAwait(false);
        var rows = await db.PlanFeatureSet.Where(pf => pf.PlanId == plan.Id).ToDictionaryAsync(pf => pf.FeatureId, cancellationToken).ConfigureAwait(false);
        await db.InTransactionAsync(async ct =>
        {
            plan.Rename(name, description, now);
            foreach (var feature in features)
            {
                if (rows.TryGetValue(feature.Id, out var row))
                {
                    row.SetIncluded(target.Contains(feature.Code));
                }
                else
                {
                    db.PlanFeatureSet.Add(PlanFeature.Create(plan.Id, feature.Id, target.Contains(feature.Code)));
                }
            }

            if (request.IsDefault && !plan.IsDefault)
            {
                await MakeDefaultAsync(plan, now, ct).ConfigureAwait(false);
            }

            audit.Record(AuditActions.PlanUpdated, "plan", plan.Id,
                oldValues: before.IsSuccess ? new { before.Value.Name, before.Value.Description, before.Value.IsDefault, before.Value.Features } : null,
                newValues: new { name, description, isDefault = request.IsDefault, features = target.Order(StringComparer.Ordinal).ToArray() });
            await db.SaveChangesAsync(ct).ConfigureAwait(false);
            return true;
        }, cancellationToken).ConfigureAwait(false);

        return await PlanViewAsync(code, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<TenantFeaturesView>> GetTenantFeaturesAsync(Guid tenantId, CancellationToken cancellationToken)
    {
        var tenant = await db.TenantSet.AsNoTracking().FirstOrDefaultAsync(t => t.Id == tenantId, cancellationToken).ConfigureAwait(false);
        if (tenant is null)
        {
            return Error.NotFound("Tenant");
        }

        var state = await LoadStateAsync(tenantId, cancellationToken).ConfigureAwait(false);
        var effective = FeatureGate.Compute(state.SwitchedOn);
        var views = FeatureCatalog.All.OrderBy(f => f.SortOrder).Select(f => new TenantFeatureView(
                f.Code,
                f.Name,
                f.Module,
                f.Description,
                f.IsCore,
                IsSwitchedOn: f.IsCore || state.SwitchedOn.Contains(f.Code),
                IsEffective: effective.Contains(f.Code),
                f.RequiresAll,
                FeatureCatalog.Graph.UnmetGroups(f.Code, effective),
                FeatureCatalog.All.Where(d => state.SwitchedOn.Contains(d.Code) && d.RequiresAll.Any(g => g.Contains(f.Code))).Select(d => d.Code).ToList(),
                state.RowsByCode.TryGetValue(f.Code, out var row) ? row.ModifiedAt : null))
            .ToList();
        return new TenantFeaturesView(tenantId, tenant.ContextVersion, views);
    }

    public async Task<Result<FeatureChangeResult>> ChangeAsync(Guid tenantId, string featureCode, FeatureChangeRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var code = (featureCode ?? string.Empty).Trim().ToUpperInvariant();
        var tenant = await db.TenantSet.FirstOrDefaultAsync(t => t.Id == tenantId, cancellationToken).ConfigureAwait(false);
        if (tenant is null)
        {
            return Error.NotFound("Tenant");
        }

        var state = await LoadStateAsync(tenantId, cancellationToken).ConfigureAwait(false);
        var switchedOn = state.SwitchedOn.Concat(CoreCodes).ToHashSet(StringComparer.Ordinal);
        var plan = request.Enable
            ? FeatureCatalog.Graph.PlanEnable(code, switchedOn, request.AutoEnableDependencies)
            : FeatureCatalog.Graph.PlanDisable(code, switchedOn, request.CascadeDisable);
        if (plan.Error is { } error)
        {
            return ToError(error);
        }

        var inUse = await CheckDataPreconditionsAsync(tenantId, plan.Changes, cancellationToken).ConfigureAwait(false);
        if (inUse is not null)
        {
            return inUse;
        }

        return await ApplyAsync(tenant, state, plan.Changes, request.Remarks, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<FeatureChangeResult>> ApplyPlanAsync(Guid tenantId, string planCode, string? remarks, CancellationToken cancellationToken)
    {
        var tenant = await db.TenantSet.FirstOrDefaultAsync(t => t.Id == tenantId, cancellationToken).ConfigureAwait(false);
        if (tenant is null)
        {
            return Error.NotFound("Tenant");
        }

        var normalizedPlan = (planCode ?? string.Empty).Trim().ToUpperInvariant();
        var featurePlan = await db.FeaturePlanSet.FirstOrDefaultAsync(p => p.Code == normalizedPlan, cancellationToken).ConfigureAwait(false);
        if (featurePlan is null)
        {
            return Error.NotFound("Plan");
        }

        var target = (await db.PlanFeatureSet.AsNoTracking().Where(pf => pf.PlanId == featurePlan.Id && pf.IsIncluded)
                .Join(db.FeatureSet, pf => pf.FeatureId, f => f.Id, (_, f) => f.Code)
                .ToListAsync(cancellationToken).ConfigureAwait(false))
            .Concat(CoreCodes)
            .ToHashSet(StringComparer.Ordinal);

        var closed = FeatureCatalog.Graph.Effective(target);
        if (!closed.SetEquals(target))
        {
            return Error.Rule(ErrorCodes.MissingDependencies, "The plan includes features whose requirements it does not include.",
                new Dictionary<string, object?> { ["features"] = target.Except(closed).Order(StringComparer.Ordinal).ToArray() });
        }

        var state = await LoadStateAsync(tenantId, cancellationToken).ConfigureAwait(false);
        var current = state.SwitchedOn.Concat(CoreCodes).ToHashSet(StringComparer.Ordinal);
        var changes = FeatureCatalog.All
            .Where(f => target.Contains(f.Code) != current.Contains(f.Code) && !f.IsCore)
            .Select(f => new FeatureChange(f.Code, target.Contains(f.Code), FeatureChangeSource.Plan))
            .ToList();

        var inUse = await CheckDataPreconditionsAsync(tenantId, changes, cancellationToken).ConfigureAwait(false);
        if (inUse is not null)
        {
            return inUse;
        }

        tenant.AssignPlan(featurePlan.Id);
        audit.Record(AuditActions.PlanApplied, "tenant", tenantId, newValues: new { plan = featurePlan.Code, remarks }, tenantId: tenantId);
        return await ApplyAsync(tenant, state, changes, remarks, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<PagedResult<FeatureHistoryItem>>> GetHistoryAsync(Guid tenantId, string? featureCode, PageRequest page, CancellationToken cancellationToken)
    {
        if (!await db.TenantSet.AnyAsync(t => t.Id == tenantId, cancellationToken).ConfigureAwait(false))
        {
            return Error.NotFound("Tenant");
        }

        var query = db.TenantFeatureHistorySet.AsNoTracking()
            .Where(h => h.TenantId == tenantId)
            .Join(db.FeatureSet, h => h.FeatureId, f => f.Id, (h, f) => new { h, f.Code, f.Name });
        if (!string.IsNullOrWhiteSpace(featureCode))
        {
            var code = featureCode.Trim().ToUpperInvariant();
            query = query.Where(x => x.Code == code);
        }

        var total = await query.LongCountAsync(cancellationToken).ConfigureAwait(false);
        var rows = await query
            .OrderByDescending(x => x.h.ModifiedAt).ThenByDescending(x => x.h.Id)
            .Skip(page.Skip).Take(page.PageSize)
            .GroupJoin(db.Users, x => x.h.ModifiedBy, u => (Guid?)u.Id, (x, users) => new { x, users })
            .SelectMany(g => g.users.DefaultIfEmpty(), (g, u) => new { g.x.h, g.x.Code, g.x.Name, UserName = u == null ? null : u.FullName })
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var items = rows.Select(r => new FeatureHistoryItem(
                r.h.Id, r.Code, r.Name, r.h.PreviousStatus, r.h.NewStatus, ValueMaps.ToDb(r.h.ChangeSource),
                r.h.ModifiedBy, r.UserName, r.h.ModifiedAt, r.h.Remarks))
            .ToList();
        return new PagedResult<FeatureHistoryItem>(items, page.Page, page.PageSize, total);
    }

    private static IEnumerable<string> CoreCodes => FeatureCatalog.All.Where(f => f.IsCore).Select(f => f.Code);

    [System.Text.RegularExpressions.GeneratedRegex("^[A-Z][A-Z0-9_]{1,29}$")]
    private static partial System.Text.RegularExpressions.Regex PlanCodePattern();

    /// <summary>Name, description and the full feature set (core added) of a plan, or why it cannot be saved.</summary>
    private static Result<(string Name, string? Description, HashSet<string> Features)> CheckPlan(SavePlanRequest request)
    {
        var name = (request.Name ?? string.Empty).Trim();
        if (name.Length is 0 or > 100)
        {
            return Error.Validation("Plan name is required (up to 100 letters).",
                new Dictionary<string, object?> { ["field"] = "name" });
        }

        var description = string.IsNullOrWhiteSpace(request.Description) ? null : request.Description.Trim();
        if (description is { Length: > 500 })
        {
            return Error.Validation("Description can be up to 500 letters.",
                new Dictionary<string, object?> { ["field"] = "description" });
        }

        var asked = (request.Features ?? []).Select(f => (f ?? string.Empty).Trim().ToUpperInvariant()).Where(f => f.Length > 0).ToHashSet(StringComparer.Ordinal);
        var unknown = asked.Where(f => !FeatureCatalog.Graph.Contains(f)).Order(StringComparer.Ordinal).ToArray();
        if (unknown.Length > 0)
        {
            return new Error(ErrorCodes.UnknownFeature, $"There is no feature {string.Join(", ", unknown)}.", ErrorType.Validation);
        }

        var target = asked.Concat(CoreCodes).ToHashSet(StringComparer.Ordinal);
        var effective = FeatureCatalog.Graph.Effective(target);
        if (!effective.SetEquals(target))
        {
            return Error.Rule(ErrorCodes.MissingDependencies, "Some features need other features that the plan does not include.",
                new Dictionary<string, object?> { ["features"] = target.Except(effective).Order(StringComparer.Ordinal).ToArray() });
        }

        return (name, description, target);
    }

    /// <summary>Only one plan is the default (used for new sign-ups).</summary>
    private async Task MakeDefaultAsync(FeaturePlan plan, DateTimeOffset now, CancellationToken ct)
    {
        var others = await db.FeaturePlanSet.Where(p => p.IsDefault && p.Id != plan.Id).ToListAsync(ct).ConfigureAwait(false);
        foreach (var other in others)
        {
            other.SetDefault(false, now);
        }

        plan.SetDefault(true, now);
    }

    private async Task<Result<PlanView>> PlanViewAsync(string code, CancellationToken ct)
    {
        var view = (await ListPlansAsync(ct).ConfigureAwait(false)).FirstOrDefault(p => p.Code == code);
        return view is null ? Error.NotFound("Plan") : view;
    }

    private async Task<Result<FeatureChangeResult>> ApplyAsync(
        Tenant tenant, TenantFeatureState state, IReadOnlyList<FeatureChange> changes, string? remarks, CancellationToken cancellationToken)
    {
        var now = clock.UtcNow;
        var applied = new List<AppliedFeatureChange>();
        await db.InTransactionAsync(async ct =>
        {
            foreach (var change in changes)
            {
                var feature = state.Features[change.Code];
                bool? previous = null;
                if (state.RowsByCode.TryGetValue(change.Code, out var row))
                {
                    previous = row.IsEnabled;
                    row.Set(change.Enable, context.UserId, now);
                }
                else
                {
                    row = TenantFeature.Create(tenant.Id, feature.Id, change.Enable, context.UserId, now);
                    db.TenantFeatureSet.Add(row);
                }

                db.TenantFeatureHistorySet.Add(TenantFeatureHistory.Record(tenant.Id, feature.Id, previous, change.Enable, change.Source, context.UserId, remarks, now));
                audit.Record(
                    change.Enable ? AuditActions.FeatureEnabled : AuditActions.FeatureDisabled,
                    "feature",
                    feature.Id,
                    oldValues: previous is null ? null : new { enabled = previous },
                    newValues: new { feature = change.Code, enabled = change.Enable, source = ValueMaps.ToDb(change.Source), remarks },
                    tenantId: tenant.Id);
                applied.Add(new AppliedFeatureChange(change.Code, change.Enable, ValueMaps.ToDb(change.Source)));
            }

            if (changes.Count > 0)
            {
                tenant.BumpContextVersion();
            }

            await db.SaveChangesAsync(ct).ConfigureAwait(false);
            return true;
        }, cancellationToken).ConfigureAwait(false);

        gate.Invalidate(tenant.Id);
        tenantAccess.Invalidate(tenant.Id);
        return new FeatureChangeResult(applied, tenant.ContextVersion);
    }

    /// <summary>
    /// MULTI_BRANCH / MULTI_WAREHOUSE cannot be switched off while the tenant still has more than one active branch or
    /// warehouse, so no stock or invoice is stranded (docs/design/03 §4.2 rule 3).
    /// </summary>
    private async Task<Error?> CheckDataPreconditionsAsync(Guid tenantId, IEnumerable<FeatureChange> changes, CancellationToken ct)
    {
        var disabling = changes.Where(c => !c.Enable).Select(c => c.Code).ToHashSet(StringComparer.Ordinal);
        if (!disabling.Contains(FeatureCodes.MultiBranch) && !disabling.Contains(FeatureCodes.MultiWarehouse))
        {
            return null;
        }

        using (context.BeginTenantScope(tenantId))
        {
            if (disabling.Contains(FeatureCodes.MultiBranch)
                && await db.BranchSet.CountAsync(b => b.IsActive, ct).ConfigureAwait(false) > 1)
            {
                return Error.Rule(ErrorCodes.FeatureInUse, "Deactivate the extra branches before switching off Multiple Branches.",
                    new Dictionary<string, object?> { ["feature"] = FeatureCodes.MultiBranch });
            }

            if (disabling.Contains(FeatureCodes.MultiWarehouse)
                && await db.WarehouseSet.CountAsync(w => w.IsActive, ct).ConfigureAwait(false) > 1)
            {
                return Error.Rule(ErrorCodes.FeatureInUse, "Deactivate the extra warehouses before switching off Multiple Warehouses.",
                    new Dictionary<string, object?> { ["feature"] = FeatureCodes.MultiWarehouse });
            }
        }

        return null;
    }

    private async Task<TenantFeatureState> LoadStateAsync(Guid tenantId, CancellationToken ct)
    {
        var features = await db.FeatureSet.ToDictionaryAsync(f => f.Code, StringComparer.Ordinal, ct).ConfigureAwait(false);
        var codeById = features.Values.ToDictionary(f => f.Id, f => f.Code);
        var rows = await db.TenantFeatureSet.Where(tf => tf.TenantId == tenantId).ToListAsync(ct).ConfigureAwait(false);
        var rowsByCode = rows.Where(r => codeById.ContainsKey(r.FeatureId)).ToDictionary(r => codeById[r.FeatureId], StringComparer.Ordinal);
        var switchedOn = rowsByCode
            .Where(kv => kv.Value.IsEnabled && features[kv.Key].IsActive)
            .Select(kv => kv.Key)
            .ToHashSet(StringComparer.Ordinal);
        return new TenantFeatureState(features, rowsByCode, switchedOn);
    }

    private static Error ToError(FeatureChangeError error) => error.Kind switch
    {
        FeatureChangeErrorKind.UnknownFeature => new Error(ErrorCodes.UnknownFeature, $"There is no feature {error.Code}.", ErrorType.NotFound),
        FeatureChangeErrorKind.CoreFeature => Error.Rule(ErrorCodes.CoreFeature, $"{error.Code} is a core feature and cannot be switched off."),
        FeatureChangeErrorKind.MissingDependencies => Error.Rule(
            ErrorCodes.MissingDependencies,
            $"{error.Code} needs other features first. Retry with autoEnableDependencies to switch them on too.",
            new Dictionary<string, object?> { ["feature"] = error.Code, ["missing"] = error.MissingGroups }),
        FeatureChangeErrorKind.HasDependents => Error.Rule(
            ErrorCodes.HasDependents,
            $"Other features need {error.Code}. Retry with cascadeDisable to switch them off too.",
            new Dictionary<string, object?> { ["feature"] = error.Code, ["dependents"] = error.Dependents }),
        _ => Error.Validation("The feature change is not valid."),
    };

    private sealed record TenantFeatureState(
        Dictionary<string, Feature> Features,
        Dictionary<string, TenantFeature> RowsByCode,
        HashSet<string> SwitchedOn);
}
