import type { FeatureCatalogItem } from './contracts.ts'

/**
 * Ticking features of a plan (Plans page, web and phone). A feature needs one feature of each of its groups; the
 * server refuses a plan that breaks this, so the screens keep the list whole as the user ticks:
 * ticking adds the first feature of every group that has none ticked; unticking removes every feature that then
 * misses a group. Core features are always in.
 */
export function withFeature(catalog: readonly FeatureCatalogItem[], selected: ReadonlySet<string>, code: string): Set<string> {
  const next = new Set(selected)
  const byCode = new Map(catalog.map((f) => [f.code, f]))
  const add = (c: string) => {
    if (next.has(c)) return
    next.add(c)
    for (const group of byCode.get(c)?.requiresAll ?? []) {
      if (!group.some((g) => next.has(g)) && group[0]) add(group[0])
    }
  }
  add(code)
  return withCore(catalog, next)
}

export function withoutFeature(catalog: readonly FeatureCatalogItem[], selected: ReadonlySet<string>, code: string): Set<string> {
  const byCode = new Map(catalog.map((f) => [f.code, f]))
  if (byCode.get(code)?.isCore) return new Set(selected)
  const next = new Set(selected)
  next.delete(code)
  let changed = true
  while (changed) {
    changed = false
    for (const c of [...next]) {
      const feature = byCode.get(c)
      if (feature && !feature.isCore && feature.requiresAll.some((group) => !group.some((g) => next.has(g)))) {
        next.delete(c)
        changed = true
      }
    }
  }
  return next
}

/** The selection with every core feature added. */
export function withCore(catalog: readonly FeatureCatalogItem[], selected: ReadonlySet<string>): Set<string> {
  const next = new Set(selected)
  for (const f of catalog) if (f.isCore) next.add(f.code)
  return next
}
