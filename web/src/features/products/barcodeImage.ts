/**
 * Barcode images for labels, drawn in the browser with bwip-js (MIT). The library is large, so it is loaded only when a
 * label is drawn. Images are returned as data: URLs and shown in <img>, so the SVG never runs inside the page.
 */

export type LabelSymbology = 'ean13' | 'ean8' | 'upca' | 'code128' | 'qr'

/** GS1 mod-10 check, the same rule as the server (BarcodeRules.CheckDigit). */
export function hasValidCheckDigit(code: string): boolean {
  if (!/^\d+$/.test(code) || code.length < 2) return false
  const digits = code.split('').map(Number)
  const check = digits.pop()!
  const sum = digits.reverse().reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === check
}

/** EAN-13, EAN-8 or UPC-A when the digits and check digit fit; Code 128 for anything else. */
export function barcodeKind(code: string): Exclude<LabelSymbology, 'qr'> {
  if (hasValidCheckDigit(code)) {
    if (code.length === 13) return 'ean13'
    if (code.length === 8) return 'ean8'
    if (code.length === 12) return 'upca'
  }
  return 'code128'
}

const bcid: Record<LabelSymbology, string> = { ean13: 'ean13', ean8: 'ean8', upca: 'upca', code128: 'code128', qr: 'qrcode' }

export async function renderBarcode(code: string, symbology: LabelSymbology): Promise<string> {
  const { toSVG } = await import('bwip-js/browser')
  const svg = toSVG(
    symbology === 'qr'
      ? { bcid: bcid.qr, text: code, scale: 3 }
      : { bcid: bcid[symbology], text: code, scale: 2, height: 10, includetext: true, textxalign: 'center' },
  )
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
