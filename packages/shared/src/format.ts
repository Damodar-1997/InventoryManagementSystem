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
