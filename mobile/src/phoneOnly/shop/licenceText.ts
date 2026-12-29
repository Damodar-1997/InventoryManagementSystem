import { formatDate, formatDateTime, type Translate } from '@ims/shared'
import type { LicenceStopReason, LicenceWarning } from '@ims/shared/licence'

/** Why the shop is stopped, in words for the shop (design 10 §4.5). */
export function stopMessage(reason: LicenceStopReason, t: Translate, checkInDays: number | undefined, activeUntil: string | null | undefined): string {
  switch (reason) {
    case 'not_activated':
      return t('This phone is not activated yet.')
    case 'not_found':
      return t('This shop’s licence was removed. Contact the app owner.')
    case 'switched_off':
      return t('This shop is switched off by the app owner. Contact the app owner.')
    case 'ended':
      return t('This shop’s licence ended on {date}. Contact the app owner.', { date: formatDate(activeUntil) })
    case 'check_in_needed':
      return t('Connect to the internet to continue. The app must check the licence at least every {n} days.', { n: checkInDays ?? 7 })
    case 'other_phone':
      return t('This shop was moved to another phone. Contact the app owner.')
    case 'clock_back':
      return t('The phone’s date or time is wrong. Set the right date and time, then tap Check now.')
    case 'update_required':
      return t('Update the app to continue.')
    case 'phone_off':
      return t('Staff phones are switched off for this shop. You can still look, and sync what this phone has. Contact the shop owner.')
  }
}

export function warningMessage(warning: LicenceWarning, t: Translate): string {
  switch (warning.kind) {
    case 'check_in_soon':
      return t('Connect to the internet before {date} to keep using the app.', { date: formatDateTime(warning.by) })
    case 'ends_soon':
      return t('This shop’s licence ends on {date}. Contact the app owner to continue.', { date: formatDate(warning.on) })
    case 'update_ready':
      return t('A new version of the app is ready ({version}).', { version: warning.version })
  }
}
