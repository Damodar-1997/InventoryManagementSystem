import { QrCode } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Spinner } from '@/components/common'
import { useT } from '@/lib/i18n'
import { formatMoney } from '../products/queries'
import { renderBarcode } from '../products/barcodeImage'
import { upiLink } from './upi'

/** A UPI QR code for the amount to pay by UPI; the customer scans it with any UPI app. */
export function UpiQr({ upiId, payeeName, amount }: { upiId: string; payeeName: string; amount: number }) {
  const t = useT()
  const link = upiLink(upiId, payeeName, amount)
  const [image, setImage] = useState<{ link: string; src: string } | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let current = true
    // A short wait while the cashier is still typing the amount.
    const timer = setTimeout(() => {
      renderBarcode(link, 'qr')
        .then((src) => {
          if (!current) return
          setImage({ link, src })
          setFailed(false)
        })
        .catch(() => {
          if (current) setFailed(true)
        })
    }, 150)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [link])

  return (
    <div className="flex items-center gap-4 rounded-lg border bg-card p-3" data-testid="upi-qr" data-link={link}>
      <div className="flex size-40 shrink-0 items-center justify-center rounded-md bg-white p-2">
        {image?.link === link ? (
          <img src={image.src} alt={t('UPI QR code to pay {amount} to {upi}', { amount: formatMoney(amount), upi: upiId })} className="size-full" />
        ) : failed ? (
          <QrCode className="size-10 text-muted-foreground" aria-hidden />
        ) : (
          <Spinner />
        )}
      </div>
      <div className="min-w-0 space-y-1 text-sm">
        <p className="font-medium">{t('Scan with any UPI app')}</p>
        <p className="font-heading text-2xl font-semibold tabular-nums">{formatMoney(amount)}</p>
        <p className="break-all text-muted-foreground">
          {t('to {name}', { name: payeeName })} · <span className="font-mono text-xs">{upiId}</span>
        </p>
        {failed ? (
          <p className="text-xs text-danger">{t('The QR code could not be drawn. The customer can pay to the UPI ID above.')}</p>
        ) : (
          <p className="text-xs text-muted-foreground">{t('Check the payment has arrived on your phone or soundbox before saving the bill.')}</p>
        )}
      </div>
    </div>
  )
}
