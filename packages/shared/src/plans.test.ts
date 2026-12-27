import { describe, expect, it } from 'vitest'
import type { FeatureCatalogItem } from './contracts.ts'
import { formatBytes } from './format.ts'
import { withFeature, withoutFeature } from './plans.ts'

const f = (code: string, requiresAll: string[][] = [], isCore = false): FeatureCatalogItem => ({ code, name: code, module: 'm', description: null, isCore, sortOrder: 0, requiresAll })
const catalog = [
  f('PRODUCTS', [], true),
  f('INVENTORY', [['PRODUCTS']]),
  f('BATCH', [['INVENTORY']]),
  f('EXPIRY', [['BATCH']]),
  f('SALES', [['PRODUCTS']]),
  f('PURCHASES', [['PRODUCTS']]),
  f('GST', [['SALES', 'PURCHASES']]),
]

describe('plan features', () => {
  it('ticking a feature ticks what it needs, and core features stay in', () => {
    expect([...withFeature(catalog, new Set(), 'EXPIRY')].sort()).toEqual(['BATCH', 'EXPIRY', 'INVENTORY', 'PRODUCTS'])
  })

  it('an "any of" group is met by a feature already ticked', () => {
    expect([...withFeature(catalog, new Set(['PRODUCTS', 'PURCHASES']), 'GST')].sort()).toEqual(['GST', 'PRODUCTS', 'PURCHASES'])
    expect([...withFeature(catalog, new Set(['PRODUCTS']), 'GST')].sort()).toEqual(['GST', 'PRODUCTS', 'SALES'])
  })

  it('unticking a feature unticks what needs it, but not core features', () => {
    const all = new Set(['PRODUCTS', 'INVENTORY', 'BATCH', 'EXPIRY', 'SALES', 'GST'])
    expect([...withoutFeature(catalog, all, 'INVENTORY')].sort()).toEqual(['GST', 'PRODUCTS', 'SALES'])
    expect([...withoutFeature(catalog, all, 'SALES')].sort()).toEqual(['BATCH', 'EXPIRY', 'INVENTORY', 'PRODUCTS'])
    expect(withoutFeature(catalog, all, 'PRODUCTS').has('PRODUCTS')).toBe(true)
  })

  it('formats sizes', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(50 * 1024 * 1024)).toBe('50 MB')
  })
})
