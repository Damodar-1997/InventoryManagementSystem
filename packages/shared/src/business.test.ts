import { afterEach, describe, expect, it } from 'vitest'
import { businessStarters, businessTypeOf, businessTypes, businessTypeStore, businessWords } from './business.ts'
import { dictionaries, translate } from './i18n.ts'

const places = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

afterEach(() => businessTypeStore.set('general'))

describe('business types', () => {
  it('swaps words for the business type, in every language', () => {
    expect(translate('en', 'Products')).toBe('Products')
    businessTypeStore.set('food')
    expect(translate('en', 'Products')).toBe('Menu')
    expect(translate('te', 'Categories')).toBe(dictionaries.te['Menu sections'])
    expect(translate('en', '{n} products', { n: 4 })).toBe('4 menu items')
    // Words the type does not change stay as they are.
    expect(translate('en', 'Customers')).toBe('Customers')
    businessTypeStore.set('electrical')
    expect(translate('hi', 'Customers')).toBe(dictionaries.hi.Parties)
    expect(translate('en', 'Products')).toBe('Products')
  })

  it('has Telugu and Hindi for every new word, with the same places, and only changes words the screens know', () => {
    for (const type of businessTypes.map((b) => b.code)) {
      for (const [english, instead] of Object.entries(businessWords[type])) {
        expect(places(instead), `${type}: ${english}`).toEqual(places(english))
        expect(dictionaries.te[instead], `te: ${instead}`).toBeTruthy()
        expect(dictionaries.hi[instead], `hi: ${instead}`).toBeTruthy()
      }
    }
  })

  it('treats an unknown type as a general shop', () => {
    expect(businessTypeOf('grocery')).toBe('grocery')
    expect(businessTypeOf('bakery')).toBe('general')
    expect(businessTypeOf(undefined)).toBe('general')
  })

  it('gives each type units with valid codes and no repeated categories', () => {
    for (const { code } of businessTypes) {
      const starter = businessStarters[code]
      for (const unit of starter.units) {
        expect(unit.code).toMatch(/^[A-Z0-9]{1,10}$/)
        expect(unit.uqc).toMatch(/^[A-Z]{3}$/)
      }
      expect(new Set(starter.categories).size).toBe(starter.categories.length)
    }
  })
})
