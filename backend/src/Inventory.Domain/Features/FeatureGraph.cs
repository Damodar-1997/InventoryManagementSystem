namespace Inventory.Domain.Features;

/// <summary>
/// Feature dependency rules (docs/design/03 §4.2–4.3), independent of storage.
/// A feature is <em>effectively enabled</em> only when it is switched on AND every dependency group has at
/// least one effectively enabled member, so a row edited by hand in the database cannot unlock a feature.
/// </summary>
public sealed class FeatureGraph
{
    private readonly Dictionary<string, FeatureDefinition> _byCode;

    /// <summary>Codes ordered so every feature comes after everything it depends on.</summary>
    private readonly IReadOnlyList<string> _topologicalOrder;

    /// <exception cref="ArgumentException">Duplicate codes, unknown or self dependencies, or a cycle.</exception>
    public FeatureGraph(IEnumerable<FeatureDefinition> definitions)
    {
        ArgumentNullException.ThrowIfNull(definitions);
        _byCode = new Dictionary<string, FeatureDefinition>(StringComparer.Ordinal);
        foreach (var definition in definitions)
        {
            if (!_byCode.TryAdd(definition.Code, definition))
            {
                throw new ArgumentException($"Duplicate feature code '{definition.Code}'.", nameof(definitions));
            }
        }

        foreach (var definition in _byCode.Values)
        {
            foreach (var group in definition.RequiresAll)
            {
                if (group.Count == 0)
                {
                    throw new ArgumentException($"Feature '{definition.Code}' has an empty dependency group.", nameof(definitions));
                }

                foreach (var required in group)
                {
                    if (required == definition.Code)
                    {
                        throw new ArgumentException($"Feature '{definition.Code}' depends on itself.", nameof(definitions));
                    }

                    if (!_byCode.ContainsKey(required))
                    {
                        throw new ArgumentException($"Feature '{definition.Code}' depends on unknown feature '{required}'.", nameof(definitions));
                    }
                }
            }
        }

        _topologicalOrder = SortTopologically();
    }

    public IReadOnlyCollection<FeatureDefinition> Definitions => _byCode.Values;

    public bool Contains(string code) => _byCode.ContainsKey(code);

    public FeatureDefinition Get(string code) =>
        _byCode.TryGetValue(code, out var definition)
            ? definition
            : throw new KeyNotFoundException($"Unknown feature '{code}'.");

    /// <summary>Features that are switched on and have all dependencies effectively enabled.</summary>
    public IReadOnlySet<string> Effective(IEnumerable<string> switchedOn)
    {
        ArgumentNullException.ThrowIfNull(switchedOn);
        var on = switchedOn.ToHashSet(StringComparer.Ordinal);
        var effective = new HashSet<string>(StringComparer.Ordinal);
        foreach (var code in _topologicalOrder)
        {
            if (on.Contains(code) && _byCode[code].RequiresAll.All(group => group.Any(effective.Contains)))
            {
                effective.Add(code);
            }
        }

        return effective;
    }

    /// <summary>Dependency groups of <paramref name="code"/> that no effectively enabled feature satisfies.</summary>
    public IReadOnlyList<IReadOnlyList<string>> UnmetGroups(string code, IEnumerable<string> switchedOn)
    {
        var effective = Effective(switchedOn);
        return Get(code).RequiresAll.Where(group => !group.Any(effective.Contains)).ToList();
    }

    /// <summary>
    /// Plans switching <paramref name="code"/> on. With <paramref name="autoEnableDependencies"/>, missing
    /// requirements are switched on too (source <see cref="FeatureChangeSource.Cascade"/>); for an OR-group
    /// the first listed alternative is chosen. Changes are ordered dependencies first.
    /// </summary>
    public FeatureChangePlan PlanEnable(string code, IEnumerable<string> switchedOn, bool autoEnableDependencies)
    {
        ArgumentNullException.ThrowIfNull(switchedOn);
        if (!Contains(code))
        {
            return FeatureChangePlan.Fail(FeatureChangeErrorKind.UnknownFeature, code);
        }

        var on = switchedOn.ToHashSet(StringComparer.Ordinal);
        var effective = Effective(on);
        if (effective.Contains(code))
        {
            return FeatureChangePlan.Ok([]);
        }

        var unmet = Get(code).RequiresAll.Where(group => !group.Any(effective.Contains)).ToList();
        if (unmet.Count > 0 && !autoEnableDependencies)
        {
            return FeatureChangePlan.Fail(FeatureChangeErrorKind.MissingDependencies, code, missing: unmet);
        }

        var toSwitchOn = new HashSet<string>(StringComparer.Ordinal);
        var visited = new HashSet<string>(StringComparer.Ordinal);
        Ensure(code);

        var changes = _topologicalOrder
            .Where(toSwitchOn.Contains)
            .Select(c => new FeatureChange(c, Enable: true, c == code ? FeatureChangeSource.Manual : FeatureChangeSource.Cascade))
            .ToList();
        return FeatureChangePlan.Ok(changes);

        // Makes `feature` effectively enabled after the plan: switch it on if needed, then satisfy each group.
        void Ensure(string feature)
        {
            if (!visited.Add(feature))
            {
                return;
            }

            if (!on.Contains(feature))
            {
                toSwitchOn.Add(feature);
            }

            foreach (var group in Get(feature).RequiresAll)
            {
                if (group.Any(m => effective.Contains(m) || visited.Contains(m)))
                {
                    continue;
                }

                // Prefer an alternative that is already switched on (it only needs its own dependencies fixed).
                Ensure(group.FirstOrDefault(on.Contains) ?? group[0]);
            }
        }
    }

    /// <summary>
    /// Plans switching <paramref name="code"/> off. Enabled features that would lose a required dependency
    /// are its dependents; with <paramref name="cascadeDisable"/> they are switched off too, otherwise the plan fails.
    /// </summary>
    public FeatureChangePlan PlanDisable(string code, IEnumerable<string> switchedOn, bool cascadeDisable)
    {
        ArgumentNullException.ThrowIfNull(switchedOn);
        if (!Contains(code))
        {
            return FeatureChangePlan.Fail(FeatureChangeErrorKind.UnknownFeature, code);
        }

        if (Get(code).IsCore)
        {
            return FeatureChangePlan.Fail(FeatureChangeErrorKind.CoreFeature, code);
        }

        var on = switchedOn.ToHashSet(StringComparer.Ordinal);
        if (!on.Contains(code))
        {
            return FeatureChangePlan.Ok([]);
        }

        var before = Effective(on);
        var after = Effective(on.Where(c => c != code));
        var dependents = _topologicalOrder.Where(c => c != code && before.Contains(c) && !after.Contains(c)).ToList();

        if (dependents.Any(c => Get(c).IsCore))
        {
            return FeatureChangePlan.Fail(FeatureChangeErrorKind.CoreFeature, code, dependents: dependents);
        }

        if (dependents.Count > 0 && !cascadeDisable)
        {
            return FeatureChangePlan.Fail(FeatureChangeErrorKind.HasDependents, code, dependents: dependents);
        }

        // Dependents first (reverse topological order), the requested feature last.
        var changes = dependents
            .AsEnumerable()
            .Reverse()
            .Select(c => new FeatureChange(c, Enable: false, FeatureChangeSource.Cascade))
            .Append(new FeatureChange(code, Enable: false, FeatureChangeSource.Manual))
            .ToList();
        return FeatureChangePlan.Ok(changes);
    }

    private List<string> SortTopologically()
    {
        var order = new List<string>(_byCode.Count);
        var state = new Dictionary<string, bool>(StringComparer.Ordinal); // false = visiting, true = done

        foreach (var code in _byCode.Values.OrderBy(d => d.SortOrder).ThenBy(d => d.Code, StringComparer.Ordinal).Select(d => d.Code))
        {
            Visit(code, []);
        }

        return order;

        void Visit(string code, List<string> path)
        {
            if (state.TryGetValue(code, out var done))
            {
                if (!done)
                {
                    throw new ArgumentException($"Feature dependency cycle: {string.Join(" -> ", path.Append(code))}.");
                }

                return;
            }

            state[code] = false;
            path.Add(code);
            foreach (var required in _byCode[code].RequiresAll.SelectMany(g => g))
            {
                Visit(required, path);
            }

            path.RemoveAt(path.Count - 1);
            state[code] = true;
            order.Add(code);
        }
    }
}
