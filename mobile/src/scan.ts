/**
 * Hands a scanned barcode to the screen that opened the scanner: that screen sets what to do with the code, then opens
 * the Scan screen, which calls it with the first code it reads.
 */
let handler: ((code: string) => void) | null = null

export function setScanHandler(next: (code: string) => void) {
  handler = next
}

export function handOverScan(code: string) {
  handler?.(code)
}
