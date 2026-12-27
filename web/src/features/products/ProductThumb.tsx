import { cn } from '@/lib/utils'
import { useProductThumbnail } from '../sales/queries'

const placeholderColours = [
  'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200',
  'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
  'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
  'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200',
  'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200',
  'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200',
]

/** No picture: the product's initials on a colour picked from its name, so products stay easy to tell apart. */
export function ProductInitials({ name, className }: { name: string; className?: string }) {
  const initials = name
    .split(/\s+/)
    .filter((word) => /\p{L}/u.test(word))
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join('')
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) | 0
  return (
    <div aria-hidden className={cn('flex size-full items-center justify-center font-semibold', placeholderColours[Math.abs(hash) % placeholderColours.length], className)}>
      {initials || '•'}
    </div>
  )
}

/**
 * A small square picture of a product for lists and pickers (the billing counter's tiles use the same thumbnails), or
 * its initials when it has none. The picture is fetched once and kept, so showing it in several places costs nothing.
 */
export function ProductThumb({ productId, imageId, name, className }: { productId: string; imageId: string | null; name: string; className?: string }) {
  const image = useProductThumbnail(productId, imageId, true)
  return (
    <span className={cn('relative inline-flex size-10 shrink-0 overflow-hidden rounded-md border bg-white', className)}>
      {image ? <img src={image} alt="" className="size-full object-contain" /> : <ProductInitials name={name} className="text-xs" />}
    </span>
  )
}
