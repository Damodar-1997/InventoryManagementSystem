import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { pageSizeFrom } from '@/lib/paging'

/** Waits until typing pauses before searching, so each keystroke is not a request. */
export function useDebounced<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

/**
 * Keeps filters in the address, so a reload or a shared link shows the same list. The page size (?pageSize=, one of
 * 10, 25, 50, 100) lives there too; changing any filter or the page size goes back to page 1.
 */
export function useFilters(defaultPageSize = 25) {
  const [params, setParams] = useSearchParams()
  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    if (!('page' in changes)) next.delete('page')
    setParams(next, { replace: true })
  }
  const pageSize = pageSizeFrom(params.get('pageSize'), defaultPageSize)
  /** Sets the page size, leaving it out of the address when it is the list's default. */
  const setPageSize = (size: number) => update({ pageSize: size === defaultPageSize ? '' : String(size) })
  return { params, update, page: Number(params.get('page') ?? '1') || 1, pageSize, setPageSize }
}

/** A search box whose debounced text is kept in the address as ?q=. */
export function useSearchBox() {
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState(params.get('q') ?? '')
  const q = useDebounced(search.trim())
  useEffect(() => {
    if ((params.get('q') ?? '') === q) return
    const next = new URLSearchParams(params)
    if (q) next.set('q', q)
    else next.delete('q')
    next.delete('page')
    setParams(next, { replace: true })
  }, [q, params, setParams])
  return { search, setSearch, q }
}
