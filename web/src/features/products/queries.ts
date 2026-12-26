import { ApiError, type CategoryView, type ProductDetail, type UnitView } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export const productKeys = {
  all: ['products'] as const,
  list: (params: object) => ['products', 'list', params] as const,
  detail: (id: string) => ['products', 'detail', id] as const,
  image: (id: string, version: number) => ['products', 'image', id, version] as const,
}

export function useCategories() {
  return useQuery({ queryKey: ['categories'], queryFn: () => api.getJson<CategoryView[]>('/api/v1/categories'), staleTime: 60_000 })
}

export function useUnits() {
  return useQuery({ queryKey: ['units'], queryFn: () => api.getJson<UnitView[]>('/api/v1/units'), staleTime: 5 * 60_000 })
}

export function useProduct(id: string | undefined) {
  return useQuery({
    queryKey: productKeys.detail(id ?? ''),
    queryFn: () => api.getJson<ProductDetail>(`/api/v1/products/${id}`),
    enabled: !!id,
  })
}

/** "Grocery › Rice" for a subcategory, the plain name for a top-level one. */
export function categoryPath(categories: CategoryView[] | undefined, id: string | null | undefined): string {
  if (!id || !categories) return ''
  const category = categories.find((c) => c.id === id)
  if (!category) return ''
  const parent = category.parentId ? categories.find((c) => c.id === category.parentId) : undefined
  return parent ? `${parent.name} › ${category.name}` : category.name
}

/** Categories in display order: each top-level category followed by its subcategories. */
export function categoryTree(categories: CategoryView[]): { category: CategoryView; depth: 0 | 1 }[] {
  const top = categories.filter((c) => !c.parentId).sort((a, b) => a.name.localeCompare(b.name))
  return top.flatMap((parent) => [
    { category: parent, depth: 0 as const },
    ...categories
      .filter((c) => c.parentId === parent.id)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((category) => ({ category, depth: 1 as const })),
  ])
}

/**
 * The product image as a data: URL. Images are served only with the user's token (never from a public URL), so they are
 * fetched as a blob and read into a data URL; the query key changes with the product version, so a new image is fetched.
 */
export function useProductImage(id: string | undefined, hasImage: boolean, version: number) {
  const image = useQuery({
    queryKey: productKeys.image(id ?? '', version),
    queryFn: async () => blobToDataUrl(await api.getBlob(`/api/v1/products/${id}/image`)),
    enabled: !!id && hasImage,
    staleTime: Infinity,
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
  })
  return hasImage ? image.data : undefined
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('The picture could not be read.'))
    reader.readAsDataURL(blob)
  })
}

/** Field errors of a 400 response ({ fields: { name: "…" } }), keyed by the API's field names. */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {}
  const fields = error.problem?.fields
  return fields && typeof fields === 'object' ? (fields as Record<string, string>) : {}
}

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** ₹1,23,456.00 (Indian digit grouping); a dash when missing. */
export function formatMoney(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : rupees.format(value)
}

/** Parses an amount typed by a person ("1,200.50", "₹ 99"); empty → null; not a number → NaN. */
export function parseAmount(value: FormDataEntryValue | string | null | undefined): number | null {
  if (typeof value !== 'string') return null
  const cleaned = value.replace(/[₹,\s]/g, '')
  if (cleaned === '') return null
  return /^-?\d+(\.\d+)?$/.test(cleaned) ? Number(cleaned) : Number.NaN
}

export const statusLabels = { active: 'Active', inactive: 'Inactive', archived: 'Archived' } as const
