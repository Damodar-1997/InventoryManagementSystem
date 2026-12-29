import { formatMoney, upiLink, type CreateInvoiceRequest, type InvoiceView, type PaymentLineRequest, type PaymentMethodView } from '@ims/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useMe, useOfflineSession } from '../authContext'
import { round2, useBill, useBillTotals } from '../billContext'
import { useBillingSetup } from '../billing'
import { messageOf } from '../errors'
import { haptic } from '../haptics'
import { Icon, type IconName } from '../icons'
import { OfflineNotReady, saveOfflineBill, type OfflineBill } from '../offline/actions'
import { isNetworkError, isOnline, useOnline } from '../offline/network'
import { getSyncState, useSyncState } from '../offline/sync'
import type { RootScreenProps } from '../navigation'
import { QrCode } from '../QrCode'
import { api } from '../session'
import { colors, font, radius, sheet, space } from '../theme'
import { Button, Card, ErrorBox, Field, Loading, Muted, Notice, Row, Screen, Segmented, Title } from '../ui'
import { useT } from '../i18n'

type Mode = 'upi' | 'cash' | 'other' | 'split' | 'credit'

const amount = (text: string | undefined) => {
  const value = Number((text ?? '').replace(/[^\d.]/g, ''))
  return Number.isFinite(value) ? value : 0
}

/**
 * Taking payment, with the same rules as the web billing screen and the server:
 * - a walk-in customer pays the whole bill;
 * - a saved customer may leave the rest on credit, up to their credit limit; their advance is used first;
 * - cash handed over may be more than the bill: the app shows the change.
 * The app is not told whether a UPI payment arrived, so the cashier checks the phone or soundbox before saving.
 */
export function PaymentScreen({ navigation }: RootScreenProps<'Payment'>) {
  const t = useT()
  const me = useMe()
  const setup = useBillingSetup()
  const bill = useBill()
  const totals = useBillTotals(setup.data)
  const queryClient = useQueryClient()
  const methods = setup.data?.paymentMethods ?? []
  const upi = methods.find((m) => m.methodType === 'upi')
  const cash = methods.find((m) => m.methodType === 'cash')
  const others = methods.filter((m) => m.methodType !== 'upi' && m.methodType !== 'cash')
  const upiId = setup.data?.settings.upiId?.trim() || null
  const customer = bill.customer

  const [mode, setMode] = useState<Mode>(upi && upiId ? 'upi' : 'cash')
  const [useCredit] = useState(true)
  const [cashGivenText, setCashGivenText] = useState('')
  const [chosenOtherId, setOtherId] = useState('')
  const otherId = chosenOtherId || others[0]?.id || ''
  const [reference, setReference] = useState('')
  const [split, setSplit] = useState<Record<string, string>>({})
  const [paidNowText, setPaidNowText] = useState('')

  const offlineSession = useOfflineSession()
  const sync = useSyncState()
  const online = useOnline()

  // Online first; when the server cannot be reached, the bill is saved on the phone with the phone's own number
  // (the same transaction id, so a bill that did reach the server is not made twice).
  const save = useMutation({
    mutationFn: async (request: CreateInvoiceRequest): Promise<{ invoice: InvoiceView } | { offline: OfflineBill }> => {
      if (isOnline() && !offlineSession) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 12_000)
        try {
          return { invoice: await api.send<InvoiceView>('POST', '/api/v1/sales/invoices', request, { signal: controller.signal }) }
        } catch (error) {
          if (!isNetworkError(error) || !getSyncState().offlineReady) throw error
        } finally {
          clearTimeout(timer)
        }
      }
      const tenantId = me.tenant?.id
      if (!tenantId) throw new OfflineNotReady()
      return {
        offline: await saveOfflineBill({
          tenantId,
          userId: me.user.id,
          request,
          products: bill.lines.map((l) => l.product),
          total,
          customer,
          onCredit: round2(total - paid),
        }),
      }
    },
    onSuccess: (saved) => {
      const change = mode === 'cash' ? Math.max(0, round2(amount(cashGivenText) - toPay)) : splitChange
      bill.clear()
      if ('offline' in saved) {
        navigation.replace('OfflineBill', { ...saved.offline, change: change > 0 ? change : undefined })
        return
      }
      const invoice = saved.invoice
      // The answer is the saved bill: the next screen shows it without asking again (Staff may not read bills).
      queryClient.setQueryData(['sales', 'invoice', invoice.id], invoice)
      void queryClient.invalidateQueries({ queryKey: ['sales'] })
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      void queryClient.invalidateQueries({ queryKey: ['mobile-products'] })
      void queryClient.invalidateQueries({ queryKey: ['mobile-product-stock'] })
      if (bill.customer) void queryClient.invalidateQueries({ queryKey: ['customers'] })
      navigation.replace('Invoice', { invoiceId: invoice.id, change: change > 0 ? change : undefined, justSaved: true })
    },
  })

  if (setup.isPending) return <Loading />
  const total = totals.result?.grandTotal ?? 0
  const credit = customer && useCredit ? Math.min(customer.unusedCredit, total) : 0
  const toPay = round2(total - credit)

  // ---- What each mode pays ----
  let payments: PaymentLineRequest[] = []
  let splitChange = 0
  if (mode === 'upi' && upi) payments = [{ paymentMethodId: upi.id, amount: toPay }]
  else if (mode === 'cash' && cash) payments = [{ paymentMethodId: cash.id, amount: toPay }]
  else if (mode === 'other' && otherId) payments = [{ paymentMethodId: otherId, amount: toPay, reference: reference.trim() || null }]
  else if (mode === 'split') {
    const nonCash = methods.filter((m) => m.id !== cash?.id).map((m) => ({ paymentMethodId: m.id, amount: round2(amount(split[m.id])), reference: null }))
    const nonCashTotal = round2(nonCash.reduce((sum, p) => sum + p.amount, 0))
    const cashGiven = cash ? amount(split[cash.id]) : 0
    const cashApplied = Math.max(0, Math.min(cashGiven, round2(toPay - nonCashTotal)))
    splitChange = round2(cashGiven - cashApplied)
    payments = [...nonCash, ...(cash ? [{ paymentMethodId: cash.id, amount: cashApplied }] : [])].filter((p) => p.amount > 0)
  } else if (mode === 'credit' && cash) {
    const now = Math.min(amount(paidNowText), toPay)
    payments = now > 0 ? [{ paymentMethodId: cash.id, amount: round2(now) }] : []
  }
  const paid = round2(payments.reduce((sum, p) => sum + p.amount, 0))
  const due = round2(toPay - paid)
  const upiAmount = mode === 'upi' ? toPay : mode === 'split' && upi ? round2(amount(split[upi.id])) : 0
  const otherMethod: PaymentMethodView | undefined = others.find((m) => m.id === otherId)

  const problem =
    totals.error ??
    (total <= 0 ? t('The bill is empty.') : null) ??
    (!customer && due > 0 ? t('Collect {amount} more, or choose a saved customer to sell on credit.', { amount: formatMoney(due) }) : null) ??
    (!customer && paid > toPay ? t('The payments are more than the bill.') : null) ??
    (customer && due > 0 && customer.creditAvailable === null ? t('{name} has no credit limit: collect {amount} more.', { name: customer.name, amount: formatMoney(due) }) : null) ??
    (customer && customer.creditAvailable !== null && due > customer.creditAvailable
      ? t("Over {name}'s credit limit: only {amount} more can go on credit.", { name: customer.name, amount: formatMoney(Math.max(0, customer.creditAvailable)) })
      : null) ??
    (mode === 'other' && otherMethod?.requiresReference && !reference.trim() ? t('Type the {method} reference number.', { method: otherMethod.name }) : null)

  function submit() {
    if (problem || save.isPending || !bill.warehouseId) return
    save.mutate({
      clientTransactionId: bill.transactionId,
      warehouseId: bill.warehouseId,
      customerId: customer?.id ?? null,
      customerName: customer ? null : bill.walkInName.trim() || null,
      customerPhone: customer ? null : bill.walkInPhone.trim() || null,
      lines: bill.lines.filter((line) => line.quantity > 0).map((line) => ({ productId: line.product.id, unitId: line.unitId, quantity: line.quantity, discountPercent: line.discountPercent || null })),
      invoiceDiscount: bill.billDiscount || null,
      payments,
      useCredit: !!customer && useCredit,
    })
  }

  const modes: { value: Mode; label: string; icon: IconName }[] = [
    ...(cash ? [{ value: 'cash' as const, label: t('Cash'), icon: 'cash' as const }] : []),
    ...(upi ? [{ value: 'upi' as const, label: 'UPI', icon: 'upi' as const }] : []),
    ...(others.length > 0 ? [{ value: 'other' as const, label: t('Card/Bank'), icon: 'card' as const }] : []),
    ...(methods.length > 1 ? [{ value: 'split' as const, label: t('Split'), icon: 'split' as const }] : []),
    ...(customer ? [{ value: 'credit' as const, label: t('Credit'), icon: 'credit' as const }] : []),
  ]
  const cashGiven = amount(cashGivenText)
  const referenceLabel = t(otherMethod?.requiresReference ? '{method} reference' : '{method} reference (optional)', { method: otherMethod?.name ?? t('Payment') })

  return (
    <Screen>
      <Card>
        <Row label={t('Bill total')} value={formatMoney(total)} strong />
        {credit > 0 && <Row label={t("{name}'s advance used", { name: customer?.name ?? '' })} value={`− ${formatMoney(credit)}`} />}
        <Text style={styles.toPay}>{formatMoney(toPay)}</Text>
        <Muted>{t('to pay')}</Muted>
      </Card>

      <View style={styles.methods} accessibilityRole="radiogroup" accessibilityLabel={t('How is it paid?')}>
        {modes.map((m) => {
          const on = m.value === mode
          return (
            <Pressable
              key={m.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={m.label}
              onPress={() => {
                if (!on) haptic.select()
                setMode(m.value)
              }}
              style={({ pressed }) => [styles.method, on && styles.methodOn, pressed && styles.pressed]}
            >
              <Icon name={m.icon} size={26} color={on ? colors.white : colors.primary} />
              <Text style={[styles.methodText, on && styles.methodTextOn]} numberOfLines={1}>{m.label}</Text>
            </Pressable>
          )
        })}
      </View>

      {mode === 'upi' && (
        <Card>
          {upiId ? (
            <>
              <Title>{t('Scan to pay {amount}', { amount: formatMoney(toPay) })}</Title>
              <QrCode value={upiLink(upiId, setup.data?.settings.upiPayeeName || me.tenant?.displayName || 'Shop', toPay)} />
              <Muted>{t('UPI ID: {upi}', { upi: upiId })}</Muted>
              <Notice tone="warning" message={t('Check that the money arrived on your phone or soundbox before you save the bill.')} />
            </>
          ) : (
            <Notice tone="warning" message={t('No UPI QR code: add your UPI ID in Business Settings → Billing on the web app. You can still record a UPI payment.')} />
          )}
        </Card>
      )}

      {mode === 'cash' && (
        <Card>
          <Field
            label={t('Cash given by customer (optional)')}
            value={cashGivenText}
            onChangeText={setCashGivenText}
            keyboardType="decimal-pad"
            placeholder={toPay.toFixed(2)}
          />
          <View style={styles.notes}>
            {quickCash(toPay).map((note) => (
              <Pressable
                key={note}
                accessibilityRole="button"
                accessibilityLabel={note === toPay ? t('Exact amount') : t('Customer gave {amount}', { amount: formatMoney(note) })}
                onPress={() => {
                  haptic.select()
                  setCashGivenText(String(note))
                }}
                style={({ pressed }) => [styles.note, cashGiven === note && styles.noteOn, pressed && styles.pressed]}
              >
                <Text style={[styles.noteText, cashGiven === note && styles.noteTextOn]}>{note === toPay ? t('Exact') : formatMoney(note)}</Text>
              </Pressable>
            ))}
          </View>
          {cashGiven > toPay && (
            <View style={styles.changeBox}>
              <Text style={styles.changeLabel}>{t('Give back')}</Text>
              <Text style={styles.change}>{formatMoney(round2(cashGiven - toPay))}</Text>
            </View>
          )}
        </Card>
      )}

      {mode === 'other' && (
        <Card>
          {others.length > 1 && <Segmented options={others.map((m) => ({ value: m.id, label: m.name }))} value={otherId} onChange={setOtherId} />}
          <Field label={referenceLabel} value={reference} onChangeText={setReference} autoCapitalize="characters" />
        </Card>
      )}

      {mode === 'split' && (
        <Card>
          <Muted>{t('Type how much is paid each way. Cash may be more than the rest: the app shows the change.')}</Muted>
          {methods.map((m) => (
            <Field key={m.id} label={m.name} value={split[m.id] ?? ''} onChangeText={(v) => setSplit((s) => ({ ...s, [m.id]: v }))} keyboardType="decimal-pad" placeholder="0" />
          ))}
          {upiAmount > 0 && upiId && (
            <>
              <Title>UPI {formatMoney(upiAmount)}</Title>
              <QrCode value={upiLink(upiId, setup.data?.settings.upiPayeeName || me.tenant?.displayName || 'Shop', upiAmount)} size={180} />
            </>
          )}
          <Row label={t('Paid')} value={formatMoney(paid)} />
          {splitChange > 0 && <Text style={styles.change}>{t('Give back {amount}', { amount: formatMoney(splitChange) })}</Text>}
          {due > 0 && <Row label={t('Still to pay')} value={formatMoney(due)} strong />}
        </Card>
      )}

      {mode === 'credit' && customer && (
        <Card>
          <Muted>
            {customer.creditAvailable === null
              ? t('{name} has no credit limit.', { name: customer.name })
              : t('{name} can take {amount} more on credit.', { name: customer.name, amount: formatMoney(Math.max(0, customer.creditAvailable)) })}
          </Muted>
          <Field label={t('Paid now in cash (optional)')} value={paidNowText} onChangeText={setPaidNowText} keyboardType="decimal-pad" placeholder="0" />
          <Row label={t('On credit')} value={formatMoney(due)} strong />
        </Card>
      )}

      {(!online || offlineSession) && (
        <Notice
          tone="warning"
          message={
            sync.offlineReady
              ? t('No internet: the bill is saved on this phone (series {series}) and sent when the internet is back.', { series: sync.device?.seriesCode ?? '' })
              : t('No internet, and this phone is not set up for offline billing.')
          }
        />
      )}
      <ErrorBox message={problem ?? (save.error ? messageOf(save.error) : null)} />
      <View style={styles.actions}>
        <Button label={`${t('Save bill')} · ${formatMoney(total)}`} onPress={submit} disabled={!!problem} busy={save.isPending} />
        <Button label={t('Back to bill')} variant="outline" onPress={() => navigation.goBack()} />
      </View>
    </Screen>
  )
}

/** Quick "customer gave" amounts: the exact amount, then the next round notes above it (₹50, ₹100, ₹500, ₹2000). */
function quickCash(toPay: number): number[] {
  if (toPay <= 0) return []
  const ups = [10, 50, 100, 500, 2000].map((step) => Math.ceil(toPay / step) * step).filter((n) => n > toPay)
  return [toPay, ...Array.from(new Set(ups)).slice(0, 3)]
}

const styles = sheet(() => ({
  toPay: { fontSize: 36, fontWeight: '700', color: colors.primary, marginTop: space.sm },
  change: { fontSize: font.big, fontWeight: '700', color: colors.warning },
  changeBox: { alignItems: 'center', paddingVertical: space.sm, borderRadius: radius.md, backgroundColor: colors.warningSoft },
  changeLabel: { fontSize: font.small, fontWeight: '600', color: colors.warning },
  pressed: { opacity: 0.6 },
  methods: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  method: { flexGrow: 1, flexBasis: '30%', minHeight: 72, gap: 2, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  methodOn: { borderColor: colors.primary, backgroundColor: colors.primary },
  methodText: { fontSize: font.body, fontWeight: '700', color: colors.text },
  methodTextOn: { color: colors.white },
  notes: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  note: { flexGrow: 1, minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  noteOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  noteText: { fontSize: font.body, fontWeight: '700', color: colors.text },
  noteTextOn: { color: colors.primary },
  actions: { gap: space.sm },
}))
