/**
 * UPI payment links (NPCI "upi://pay" deep link) for the QR code on the payment screen. Any UPI app (GPay, PhonePe,
 * Paytm, BHIM, bank apps) that scans the code opens a payment to the business's UPI ID with the amount filled in.
 * The money goes straight to the business's bank; the app is not told whether it was paid, so the cashier checks the
 * payment arrived (phone or soundbox) before saving the bill.
 */
export function upiLink(upiId: string, payeeName: string, amount: number): string {
  const params = [
    ['pa', upiId],
    ['pn', payeeName.trim().slice(0, 50)],
    ['am', amount.toFixed(2)],
    ['cu', 'INR'],
  ]
  return `upi://pay?${params.map(([key, value]) => `${key}=${encodeURIComponent(value!)}`).join('&')}`
}
