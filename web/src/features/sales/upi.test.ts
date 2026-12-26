import { describe, expect, it } from 'vitest'
import { upiLink } from './upi'

describe('upiLink', () => {
  it('builds a upi://pay link with the payee, amount in rupees and INR', () => {
    expect(upiLink('shop@ybl', 'Ravi & Sons', 499)).toBe('upi://pay?pa=shop%40ybl&pn=Ravi%20%26%20Sons&am=499.00&cu=INR')
    expect(upiLink('shop@ybl', 'Shop', 0.5)).toContain('am=0.50')
  })
})
