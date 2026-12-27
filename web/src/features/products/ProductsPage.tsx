import { type PagedResult, type ProductListItem, toQuery } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { ImageIcon, Plus, Printer, Search, Upload } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, NavLink, useSearchParams } from 'react-router'
import { ListExportButtons } from '@/components/ExportButtons'
import { EmptyState, PageHeader, Pagination, QueryState } from '@/components/common'
import { pageSizeFrom } from '@/lib/paging'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button-variants'
import { Input, Select } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { categoryTree, formatMoney, productKeys, statusLabels, useCategories } from './queries'

/** Tabs across the Products area: products, categories and units. */
export function ProductsNav() {
  const links = [
    { to: '/products', label: 'Products', end: true },
    { to: '/products/categories', label: 'Categories', end: false },
    { to: '/products/units', label: 'Units', end: false },
  ]
  return (
    <nav aria-label="Products area" className="flex gap-1 border-b">
      {links.map((link) => (
        <NavLink
          key={link.to}
          to={link.to}
          end={link.end}
          className={({ isActive }) =>
            cn('-mb-px border-b-2 px-3 py-2 text-sm font-medium', isActive ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')
          }
        >
          {link.label}
        </NavLink>
      ))}
    </nav>
  )
}

/** Waits until typing pauses before searching, so each keystroke is not a request. */
function useDebounced<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

const statusVariant = { active: 'success', inactive: 'warning', archived: 'neutral' } as const

export function ProductsPage() {
  const { can } = useCan()
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState(params.get('q') ?? '')
  const q = useDebounced(search.trim())
  const categoryId = params.get('category') ?? ''
  const status = params.get('status') ?? ''
  const sort = params.get('sort') ?? 'name'
  const page = Number(params.get('page') ?? '1') || 1
  const pageSize = pageSizeFrom(params.get('pageSize'))
  const categories = useCategories()

  // The search, filters and page live in the address, so a reload or a link keeps them.
  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    if (!('page' in changes)) next.delete('page')
    setParams(next, { replace: true })
  }
  useEffect(() => {
    if ((params.get('q') ?? '') === q) return
    const next = new URLSearchParams(params)
    if (q) next.set('q', q)
    else next.delete('q')
    next.delete('page')
    setParams(next, { replace: true })
  }, [q, params, setParams])

  const query = { q: q || undefined, categoryId: categoryId || undefined, status: status || undefined, sort, page, pageSize }
  const products = useQuery({
    queryKey: productKeys.list(query),
    queryFn: () => api.getJson<PagedResult<ProductListItem>>(`/api/v1/products${toQuery(query)}`),
    placeholderData: (previous) => previous,
  })

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Products"
        description="Everything you buy and sell, with prices, GST, units and barcodes."
        actions={
          <>
            {can({ permission: 'products.export' }) && <ListExportButtons path="/api/v1/products/export" query={query} name="products" />}
            {can({ feature: 'BARCODE', permission: 'labels.print' }) && (
              <Link to="/products/labels" className={buttonVariants({ variant: 'outline' })}>
                <Printer aria-hidden /> Print labels
              </Link>
            )}
            {can({ permission: 'products.import' }) && (
              <Link to="/products/import" className={buttonVariants({ variant: 'outline' })}>
                <Upload aria-hidden /> Import
              </Link>
            )}
            {can({ permission: 'products.manage' }) && (
              <Link to="/products/new" className={buttonVariants()}>
                <Plus aria-hidden /> Add product
              </Link>
            )}
          </>
        }
      />
      <ProductsNav />
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" aria-hidden />
          <Input
            aria-label="Search products"
            placeholder="Search by name, SKU, brand, model, category… or scan a barcode"
            className="pl-9"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            autoFocus
          />
        </div>
        <Select aria-label="Category" className="w-52" value={categoryId} onChange={(event) => update({ category: event.target.value })}>
          <option value="">All categories</option>
          {categoryTree(categories.data ?? []).map(({ category, depth }) => (
            <option key={category.id} value={category.id}>
              {depth === 1 ? `\u00a0\u00a0\u00a0${category.name}` : category.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Status" className="w-40" value={status} onChange={(event) => update({ status: event.target.value })}>
          <option value="">Active and inactive</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="archived">Archived</option>
          <option value="all">All, with archived</option>
        </Select>
        <Select aria-label="Sort by" className="w-44" value={sort} onChange={(event) => update({ sort: event.target.value })}>
          <option value="name">Name A–Z</option>
          <option value="-name">Name Z–A</option>
          <option value="sku">SKU</option>
          <option value="price">Price, low to high</option>
          <option value="-price">Price, high to low</option>
          <option value="-updated">Recently changed</option>
          <option value="priority">Priority order</option>
        </Select>
      </div>
      <QueryState query={products}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState>
              {q || categoryId || status ? 'No products match.' : 'No products yet. Add your first product, or import them from a CSV file.'}
            </EmptyState>
          ) : (
            <>
              <Table aria-busy={products.isFetching}>
                <THead>
                  <tr>
                    <TH>Product</TH>
                    <TH>SKU</TH>
                    <TH>Category</TH>
                    <TH className="text-right">Price</TH>
                    <TH className="text-right">MRP</TH>
                    <TH className="text-right">GST</TH>
                    <TH>Status</TH>
                  </tr>
                </THead>
                <TBody>
                  {data.items.map((product) => (
                    <TR key={product.id}>
                      <TD>
                        <Link to={`/products/${product.id}`} className="font-medium text-primary hover:underline">
                          {product.name}
                        </Link>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          {(product.brand || product.model) && <span className="text-foreground/80">{[product.brand, product.model].filter(Boolean).join(' · ')}</span>}
                          <span>per {product.baseUnitCode}</span>
                          {product.primaryBarcode && <span className="font-mono">{product.primaryBarcode}</span>}
                          {product.hasImage && <ImageIcon className="size-3" aria-label="Has a picture" />}
                        </div>
                      </TD>
                      <TD className="font-mono text-xs whitespace-nowrap">{product.sku}</TD>
                      <TD>{product.categoryName ?? '—'}</TD>
                      <TD className="text-right whitespace-nowrap tabular-nums">{formatMoney(product.sellingPrice)}</TD>
                      <TD className="text-right whitespace-nowrap tabular-nums">{formatMoney(product.mrp)}</TD>
                      <TD className="text-right tabular-nums">{product.gstRate}%</TD>
                      <TD>
                        <Badge variant={statusVariant[product.status]}>{statusLabels[product.status]}</Badge>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pagination page={data.page} pageSize={data.pageSize} totalCount={data.totalCount} onPageChange={(next) => update({ page: String(next) })} onPageSizeChange={(size) => update({ pageSize: size === 25 ? '' : String(size) })} />
            </>
          )
        }
      </QueryState>
    </div>
  )
}
