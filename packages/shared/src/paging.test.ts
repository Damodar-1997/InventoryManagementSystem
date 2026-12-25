import { describe, expect, it } from 'vitest'
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, normalizePageRequest, totalPages } from './paging.ts'

// Mirrors backend/tests/Inventory.Application.Tests/PageRequestTests.cs: both sides must agree.
describe('normalizePageRequest', () => {
  it.each([
    [undefined, undefined, 1, DEFAULT_PAGE_SIZE],
    [0, 0, 1, DEFAULT_PAGE_SIZE],
    [-5, -1, 1, DEFAULT_PAGE_SIZE],
    [3, 50, 3, 50],
    [2, 5000, 2, MAX_PAGE_SIZE],
  ])('page=%s size=%s → page %s, size %s', (page, size, expectedPage, expectedSize) => {
    expect(normalizePageRequest(page, size)).toEqual({ page: expectedPage, pageSize: expectedSize })
  })

  it('ignores NaN', () => {
    expect(normalizePageRequest(Number.NaN, Number.NaN)).toEqual({ page: 1, pageSize: DEFAULT_PAGE_SIZE })
  })
})

describe('totalPages', () => {
  it('is at least 1 and rounds up', () => {
    expect(totalPages({ pageSize: 25, totalCount: 0 })).toBe(1)
    expect(totalPages({ pageSize: 25, totalCount: 26 })).toBe(2)
  })
})
