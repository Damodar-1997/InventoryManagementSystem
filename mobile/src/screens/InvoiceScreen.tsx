import {
  billWhatsAppLink,
  formatDateTime,
  formatMoney,
  whatsAppNumber,
  type EmailStatusView,
  type InvoiceListItem,
  type InvoiceView,
  type PagedResult,
  type WhatsAppStatusView,
} from '@ims/shared'
import { StackActions } from '@react-navigation/native'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { FlatList, Linking, StyleSheet, Text, View } from 'react-native'
import { useAuth } from '../authContext'
import { BillDone } from '../BillDone'
import { useBillingSetup, useMessaging } from '../billing'
import { loadErrorOf, messageOf } from '../errors'
import { useDebounced } from '../hooks'
import type { RootScreenProps } from '../navigation'
import { api } from '../session'
import { colors, font, sheet, space } from '../theme'
import { Badge, Button, Card, Chips, Empty, ErrorBox, Field, ListItem, Loading, Muted, Notice, Row, Screen, Segmented, Title, ListScreen } from '../ui'
import { useT } from '../i18n'

const paymentBadge = { unpaid: { label: 'Unpaid', tone: 'danger' }, partial: { label: 'Part paid', tone: 'warning' }, paid: { label: 'Paid', tone: 'success' } } as const

/** A saved bill: what was sold, what was paid, and sending it to the customer. */
export function InvoiceScreen({ route, navigation }: RootScreenProps<'Invoice'>) {
  const t = useT()
  const { invoiceId, change, justSaved } = route.params
  const { can } = useAuth()
  const canBill = can({ feature: 'SALES', permission: 'sales.invoice.create' })
  const nextBill = () => {
    navigation.dispatch(StackActions.popToTop())
    navigation.navigate('Tabs', { screen: 'Bill' })
  }
  const invoice = useQuery({
    queryKey: ['sales', 'invoice', invoiceId],
    queryFn: () => api.getJson<InvoiceView>(`/api/v1/sales/invoices/${invoiceId}`),
    enabled: can({ permission: 'sales.view' }),
  })

  if (invoice.isPending && !invoice.data) return <Loading />
  const bill = invoice.data
  if (!bill) return <Screen><ErrorBox message={invoice.error ? messageOf(invoice.error) : t('This bill cannot be shown.')} /></Screen>

  const cancelled = bill.status === 'cancelled'
  return (
    <Screen refreshing={invoice.isRefetching} onRefresh={can({ permission: 'sales.view' }) ? () => void invoice.refetch() : undefined}>
      {justSaved ? (
        <>
          <BillDone
            title={bill.amountDue > 0 ? t('Bill saved') : t('Payment received')}
            total={bill.grandTotal}
            number={bill.invoiceNo}
            note={bill.amountDue > 0 ? t('{amount} on credit', { amount: formatMoney(bill.amountDue) }) : bill.customerName}
            change={change}
          />
          {canBill && <Button label={`${t('Next bill')} →`} onPress={nextBill} />}
        </>
      ) : change ? (
        <Notice tone="success" message={t('Bill saved. Give back {amount} change.', { amount: formatMoney(change) })} />
      ) : null}
      <Card>
        <View style={styles.head}>
          <Title>{bill.invoiceNo}</Title>
          {cancelled ? (
            <Badge label={t('Cancelled')} tone="danger" />
          ) : (
            <Badge label={t(paymentBadge[bill.paymentStatus].label)} tone={paymentBadge[bill.paymentStatus].tone} />
          )}
        </View>
        <Muted>
          {formatDateTime(bill.createdAt)} · {bill.customerName ?? t('Walk-in customer')}
        </Muted>
        {bill.lines.map((line) => (
          <View key={line.lineNo} style={styles.line}>
            <View style={styles.flex}>
              <Text style={styles.lineName}>{line.productName}</Text>
              <Muted>
                {Number(line.quantity)} {line.unitCode} × {formatMoney(line.unitPrice)}
                {line.discountPercent > 0 ? ` · ${t('{n}% off', { n: line.discountPercent })}` : ''}
              </Muted>
            </View>
            <Text style={styles.lineTotal}>{formatMoney(line.lineTotal)}</Text>
          </View>
        ))}
        {bill.itemDiscountTotal + bill.invoiceDiscount > 0 && <Row label={t('Discount')} value={`− ${formatMoney(bill.itemDiscountTotal + bill.invoiceDiscount)}`} />}
        {bill.igstAmount > 0 && <Row label="IGST" value={formatMoney(bill.igstAmount)} />}
        {bill.cgstAmount + bill.sgstAmount > 0 && <Row label="CGST + SGST" value={formatMoney(bill.cgstAmount + bill.sgstAmount)} />}
        {bill.roundOff !== 0 && <Row label={t('Round off')} value={formatMoney(bill.roundOff)} />}
        <Row label={t('Total')} value={formatMoney(bill.grandTotal)} strong />
        {bill.payments
          .filter((p) => !p.released)
          .map((p) => (
            <Row key={p.paymentId} label={t('Paid by {method}', { method: p.method })} value={formatMoney(p.amount)} />
          ))}
        {!cancelled && bill.amountDue > 0 && <Row label={t('Due')} value={formatMoney(bill.amountDue)} strong />}
        {cancelled && bill.cancelReason ? <Muted>{t('Cancelled: {reason}', { reason: bill.cancelReason })}</Muted> : null}
      </Card>

      <SendBill invoice={bill} />

      {bill.canCancel && can({ feature: 'SALES', permission: 'sales.invoice.cancel' }) && <CancelBill key={bill.status} invoice={bill} />}

      {canBill && !justSaved && <Button label={t('New bill')} onPress={nextBill} />}
    </Screen>
  )
}

/**
 * Cancels a bill of this month (same rules as the website): the stock goes back, and money paid is given back now or
 * kept as the customer's credit. The bill is kept, marked cancelled; it is never deleted.
 */
function CancelBill({ invoice }: { invoice: InvoiceView }) {
  const t = useT()
  const setup = useBillingSetup()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [refund, setRefund] = useState(!invoice.customerId)
  const methods = setup.data?.paymentMethods ?? []
  const [methodId, setMethodId] = useState('')
  const paid = invoice.amountPaid > 0
  const cancel = useMutation({
    mutationFn: () =>
      api.send<InvoiceView>('POST', `/api/v1/sales/invoices/${invoice.id}/cancel`, {
        reason: reason.trim(),
        refund: refund && paid,
        refundMethodId: refund && paid ? methodId || methods[0]?.id || null : null,
      }),
    onSuccess: (view) => {
      queryClient.setQueryData(['sales', 'invoice', invoice.id], view)
      void queryClient.invalidateQueries({ queryKey: ['sales'] })
      void queryClient.invalidateQueries({ queryKey: ['mobile-stock-grid'] })
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })

  if (!open) return <Button label={t('Cancel this bill')} variant="outline" onPress={() => setOpen(true)} />
  return (
    <Card>
      <Title>{t('Cancel this bill')}</Title>
      <Muted>{t('The products go back into stock. The bill is kept and marked cancelled.')}</Muted>
      <Field label={t('Why is it cancelled?')} value={reason} onChangeText={setReason} maxLength={300} />
      {paid && invoice.customerId ? (
        <Segmented
          options={[
            { value: 'credit', label: t('Keep as credit') },
            { value: 'refund', label: t('Give money back') },
          ]}
          value={refund ? 'refund' : 'credit'}
          onChange={(value) => setRefund(value === 'refund')}
        />
      ) : null}
      {paid && refund && methods.length > 0 ? (
        <Chips label={t('Give back by')} options={methods.map((m) => ({ value: m.id, label: t(m.name) }))} value={methodId || methods[0]!.id} onChange={setMethodId} />
      ) : null}
      {paid && <Muted>{refund ? t('Give back {amount}.', { amount: formatMoney(invoice.amountPaid) }) : t('{amount} stays with the customer as credit for the next bill.', { amount: formatMoney(invoice.amountPaid) })}</Muted>}
      <ErrorBox message={cancel.error ? t(messageOf(cancel.error)) : null} />
      <Button label={t('Cancel the bill')} variant="danger" busy={cancel.isPending} disabled={!reason.trim()} onPress={() => cancel.mutate()} />
      <Button label={t('Keep the bill')} variant="outline" onPress={() => setOpen(false)} />
    </Card>
  )
}

/**
 * Sends the bill: by the business's WhatsApp number (Meta Cloud API) or e-mail when they are set up; otherwise WhatsApp
 * opens on this phone with the message typed in (free click-to-chat, ADR 0009).
 */
function SendBill({ invoice }: { invoice: InvoiceView }) {
  const t = useT()
  const { can } = useAuth()
  const messaging = useMessaging()
  const setup = useBillingSetup()
  const [phone, setPhone] = useState(invoice.customerPhone ?? '')
  const [email, setEmail] = useState('')
  const canSend = can({ permission: 'sales.view' })

  const whatsApp = useMutation({
    mutationFn: () => api.send<WhatsAppStatusView>('POST', `/api/v1/sales/invoices/${invoice.id}/whatsapp`, { to: phone.trim() || null }),
  })
  const mail = useMutation({
    mutationFn: () => api.send<EmailStatusView>('POST', `/api/v1/sales/invoices/${invoice.id}/email`, { to: email.trim() || null }),
  })

  const options = { upiId: setup.data?.settings.upiId ?? null, footer: setup.data?.settings.whatsAppFooter ?? null }
  const openWhatsApp = () => void Linking.openURL(billWhatsAppLink({ ...invoice, customerPhone: phone.trim() || invoice.customerPhone }, options))
  const sentByItself = messaging?.whatsAppReady && messaging.whatsAppBillsAutomatic && !!whatsAppNumber(invoice.customerPhone)

  return (
    <Card>
      <Title>{t('Send to customer')}</Title>
      {sentByItself && <Notice tone="success" message={t('The bill goes to the customer on WhatsApp by itself.')} />}
      <Field label={t('Mobile / WhatsApp')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={14} />
      {messaging?.whatsAppReady && canSend ? (
        <Button label={t('Send on WhatsApp')} onPress={() => whatsApp.mutate()} busy={whatsApp.isPending} disabled={!whatsAppNumber(phone)} />
      ) : (
        <Button label={t('Open WhatsApp')} onPress={openWhatsApp} />
      )}
      {whatsApp.isSuccess && <Notice tone="success" message={t('Queued: WhatsApp sends it in a moment.')} />}
      <ErrorBox message={whatsApp.error ? messageOf(whatsApp.error) : null} />
      {messaging?.emailReady && canSend && (
        <>
          <Field label={t('E-mail')} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
          <Button label={t('Send by e-mail')} variant="outline" onPress={() => mail.mutate()} busy={mail.isPending} disabled={!email.includes('@')} />
          {mail.isSuccess && <Notice tone="success" message={t('Queued: the e-mail goes out in a moment.')} />}
          <ErrorBox message={mail.error ? messageOf(mail.error) : null} />
        </>
      )}
    </Card>
  )
}

/** The latest bills, newest first, with a search by number, customer or phone. */
export function InvoicesScreen({ navigation }: RootScreenProps<'Invoices'>) {
  const t = useT()
  const [text, setText] = useState('')
  const q = useDebounced(text.trim())
  const list = useInfiniteQuery({
    queryKey: ['sales', 'invoices', 'mobile', q],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ page: String(pageParam), pageSize: '25' })
      if (q) params.set('q', q)
      return api.getJson<PagedResult<InvoiceListItem>>(`/api/v1/sales/invoices?${params}`)
    },
    getNextPageParam: (last) => (last.page * last.pageSize < last.totalCount ? last.page + 1 : undefined),
  })
  const rows = list.data?.pages.flatMap((p) => p.items) ?? []

  return (
    <ListScreen>
      <View style={styles.filters}>
        <Field label={t('Search')} value={text} onChangeText={setText} placeholder={t('Bill number, customer or phone')} autoCorrect={false} />
      </View>
      <ErrorBox message={loadErrorOf(list.error)} />
      <FlatList
        data={rows}
        keyExtractor={(row) => row.id}
        contentContainerStyle={styles.list}
        refreshing={list.isRefetching && !list.isFetchingNextPage}
        onRefresh={() => void list.refetch()}
        onEndReached={() => list.hasNextPage && !list.isFetchingNextPage && void list.fetchNextPage()}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={list.isPending ? <Loading /> : <Empty icon="bills" message={t('No bills found.')} />}
        renderItem={({ item }) => (
          <ListItem
            title={`${item.invoiceNo} · ${formatMoney(item.grandTotal)}`}
            subtitle={`${formatDateTime(item.createdAt)} · ${item.customerName ?? t('Walk-in')}`}
            right={
              item.status === 'cancelled' ? (
                <Badge label={t('Cancelled')} tone="danger" />
              ) : (
                <Badge label={t(paymentBadge[item.paymentStatus].label)} tone={paymentBadge[item.paymentStatus].tone} />
              )
            }
            onPress={() => navigation.navigate('Invoice', { invoiceId: item.id })}
          />
        )}
      />
    </ListScreen>
  )
}

const styles = sheet(() => ({
  flex: { flex: 1 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  line: { flexDirection: 'row', gap: space.sm, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  lineName: { fontSize: font.body, fontWeight: '600', color: colors.text },
  lineTotal: { fontSize: font.body, fontWeight: '600', color: colors.text },
  filters: { padding: space.lg, paddingBottom: space.sm },
  list: { paddingHorizontal: space.lg, paddingBottom: space.xl * 2 },
}))
