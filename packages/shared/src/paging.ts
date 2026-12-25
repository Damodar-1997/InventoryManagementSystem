/**
 * Paging contract shared with the API (backend: Inventory.Shared.Paging.PageRequest).
 * Keep the constants and normalisation rules identical on both sides.
 */
export const DEFAULT_PAGE_SIZE = 25
export const MAX_PAGE_SIZE = 100

export interface PageRequest {
  page: number
  pageSize: number
}

export interface PagedResult<T> {
  items: T[]
  page: number
  pageSize: number
  totalCount: number
}

/** Same rules as the server: page from 1, page size defaulted and capped. */
export function normalizePageRequest(page?: number | null, pageSize?: number | null): PageRequest {
  const p = page == null || !Number.isFinite(page) || page < 1 ? 1 : Math.floor(page)
  let size = pageSize == null || !Number.isFinite(pageSize) || pageSize < 1 ? DEFAULT_PAGE_SIZE : Math.floor(pageSize)
  if (size > MAX_PAGE_SIZE) size = MAX_PAGE_SIZE
  return { page: p, pageSize: size }
}

export function totalPages(result: Pick<PagedResult<unknown>, 'pageSize' | 'totalCount'>): number {
  return result.totalCount === 0 ? 1 : Math.ceil(result.totalCount / result.pageSize)
}
