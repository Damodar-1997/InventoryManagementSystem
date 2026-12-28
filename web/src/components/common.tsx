import { totalPages } from '@ims/shared'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { errorMessage } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { Alert } from './ui/alert'
import { Button } from './ui/button'
import { Select } from './ui/form'
import { pageSizes, pageWindow } from '@/lib/paging'

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="space-y-1">
        <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

export function Spinner({ label }: { label?: string }) {
  const t = useT()
  return (
    <div role="status" className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin" aria-hidden /> {label ?? t('Loading…')}
    </div>
  )
}

/** Loading and error states for a query; renders children once data is there. */
export function QueryState<T>({ query, children }: { query: { isPending: boolean; error: unknown; data: T | undefined }; children: (data: T) => ReactNode }) {
  if (query.isPending) return <Spinner />
  if (query.error || query.data === undefined) return <Alert variant="error">{errorMessage(query.error)}</Alert>
  return <>{children(query.data)}</>
}

/**
 * Paging under a list: which rows are showing, a rows-per-page choice (when the list passes onPageSizeChange), and
 * first / previous / page numbers / next / last.
 */
export function Pagination({
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
}: {
  page: number
  pageSize: number
  totalCount: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (pageSize: number) => void
}) {
  const t = useT()
  const pages = totalPages({ pageSize, totalCount })
  const first = totalCount === 0 ? 0 : (page - 1) * pageSize + 1
  const last = Math.min(page * pageSize, totalCount)
  return (
    <nav aria-label={t('Pagination')} className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground print:hidden">
      <span>
        {totalCount === 0
          ? t('No records')
          : t(totalCount === 1 ? 'Showing {first}–{last} of {total} record' : 'Showing {first}–{last} of {total} records', { first, last, total: totalCount })}{' '}
        · {t('page {page} of {pages}', { page, pages })}
      </span>
      <div className="flex flex-wrap items-center gap-3">
        {onPageSizeChange && (
          <label className="flex items-center gap-2">
            {t('Rows per page')}
            <Select aria-label={t('Rows per page')} className="h-8 w-auto min-w-24 py-0" value={String(pageSize)} onChange={(e) => onPageSizeChange(Number(e.target.value))}>
              {pageSizes.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </Select>
          </label>
        )}
        <div className="flex items-center gap-1">
          <Button variant="outline" size="sm" onClick={() => onPageChange(1)} disabled={page <= 1} aria-label={t('First page')}>
            <ChevronsLeft />
          </Button>
          <Button variant="outline" size="sm" onClick={() => onPageChange(page - 1)} disabled={page <= 1} aria-label={t('Previous page')}>
            <ChevronLeft />
          </Button>
          {pageWindow(page, pages).map((n, index) =>
            n === null ? (
              <span key={`gap-${index}`} className="px-1" aria-hidden>
                …
              </span>
            ) : (
              <Button
                key={n}
                variant={n === page ? 'default' : 'outline'}
                size="sm"
                className="min-w-8 tabular-nums"
                onClick={() => onPageChange(n)}
                aria-label={t('Page {n}', { n })}
                aria-current={n === page ? 'page' : undefined}
              >
                {n}
              </Button>
            ),
          )}
          <Button variant="outline" size="sm" onClick={() => onPageChange(page + 1)} disabled={page >= pages} aria-label={t('Next page')}>
            <ChevronRight />
          </Button>
          <Button variant="outline" size="sm" onClick={() => onPageChange(pages)} disabled={page >= pages} aria-label={t('Last page')}>
            <ChevronsRight />
          </Button>
        </div>
      </div>
    </nav>
  )
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{children}</p>
}
