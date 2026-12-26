/** The rows-per-page choices every list offers (the server caps a page at 100). */
export const pageSizes = [10, 25, 50, 100] as const

/** A page size from the address: one of the choices, else the list's default. */
export function pageSizeFrom(value: string | null | undefined, fallback = 25): number {
  const size = Number(value)
  return (pageSizes as readonly number[]).includes(size) ? size : fallback
}

/** The page numbers to show: the first, the last, and two either side of the current one, with gaps as null. */
export function pageWindow(page: number, pages: number): (number | null)[] {
  const shown = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2].filter((n) => n >= 1 && n <= pages))
  const sorted = [...shown].sort((a, b) => a - b)
  const result: (number | null)[] = []
  for (const n of sorted) {
    const last = result.at(-1)
    if (typeof last === 'number' && n - last === 2) result.push(n - 1)
    else if (typeof last === 'number' && n - last > 2) result.push(null)
    result.push(n)
  }
  return result
}
