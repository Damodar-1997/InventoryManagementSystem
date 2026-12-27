/** Money and date text used by both apps and by the customer messages. */

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dateOnly = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' })
const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' })

/** ₹1,23,456.00 (Indian digit grouping); a dash when missing. */
export function formatMoney(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : rupees.format(value)
}

/** "26 Dec 2026"; a dash when missing. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : dateOnly.format(date)
}

/** "26 Dec 2026, 2:15 pm" in the device's time zone; a dash when missing. */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : dateTime.format(date)
}

/** "0 B", "12.4 KB", "3.1 MB", "1.2 GB" (1 KB = 1024 bytes). */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return unit === 0 ? `${value} B` : `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`
}
