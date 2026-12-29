import {
  dueReminderMessage,
  formatDate,
  formatMoney,
  receiptMessage,
  whatsAppUrl,
  type CollectPaymentRequest,
  type CustomerLedgerView,
  type CustomerListItem,
  type CustomerPick,
  type CustomerView,
  type PagedResult,
  type PaymentCollected,
  type WhatsAppStatusView,
} from '@ims/shared'
import { useNavigation } from '@react-navigation/native'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { FlatList, Linking, View } from 'react-native'
import { useAuth, useMe } from '../authContext'
import { useBill } from '../billContext'
import { useBillingSetup, useMessaging } from '../billing'
import { loadErrorOf, messageOf } from '../errors'
import { useDebounced } from '../hooks'
import type { RootScreenProps } from '../navigation'
import { api, newTransactionId } from '../session'
import { useOfflineMode } from '../offline/mode'
import { OfflineCustomer, OfflineCustomersList, OfflinePickCustomer } from './OfflineCustomers'
import { sheet, space } from '../theme'
import { Badge, Button, Card, Empty, ErrorBox, Field, ListItem, Loading, Muted, Notice, Row, Screen, Segmented, Title, ListScreen } from '../ui'
import { useT } from '../i18n'

/** "₹1,200.00 due" / "₹300.00 advance" / "Settled". */
function balanceText(balance: number): string {
  if (balance > 0) return `${formatMoney(balance)} due`
  if (balance < 0) return `${formatMoney(-balance)} advance`
  return 'Settled'
}

const ledgerLabels = { opening: 'Opening balance', invoice: 'Bill', invoice_cancel: 'Bill cancelled', receipt: 'Payment received', refund: 'Refund paid' } as const

export function CustomersScreen() {
  return useOfflineMode() ? <OfflineCustomersList /> : <OnlineCustomers />
}

function OnlineCustomers() {
  const navigation = useNavigation()
  const [text, setText] = useState('')
  const [owing, setOwing] = useState<'all' | 'due'>('all')
  const q = useDebounced(text.trim())
  const list = useInfiniteQuery({
    queryKey: ['customers', 'mobile', q, owing],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ page: String(pageParam), pageSize: '25' })
      if (q) params.set('q', q)
      if (owing === 'due') params.set('due', 'true')
      return api.getJson<PagedResult<CustomerListItem>>(`/api/v1/customers?${params}`)
    },
    getNextPageParam: (last) => (last.page * last.pageSize < last.totalCount ? last.page + 1 : undefined),
  })
  const rows = list.data?.pages.flatMap((p) => p.items) ?? []

  return (
    <ListScreen>
      <View style={styles.filters}>
        <Field label="Search" value={text} onChangeText={setText} placeholder="Name, phone or GSTIN" autoCorrect={false} />
        <Segmented
          options={[
            { value: 'all', label: 'All' },
            { value: 'due', label: 'Owe money' },
          ]}
          value={owing}
          onChange={setOwing}
        />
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
        ListEmptyComponent={list.isPending ? <Loading /> : <Empty icon="customers" message="No customers found." />}
        renderItem={({ item }) => (
          <ListItem
            title={item.name}
            subtitle={item.phone}
            right={<Badge label={balanceText(item.balance)} tone={item.balance > 0 ? 'warning' : item.balance < 0 ? 'success' : 'neutral'} />}
            onPress={() => navigation.navigate('Customer', { customerId: item.id, name: item.name })}
          />
        )}
      />
    </ListScreen>
  )
}

/** One customer: balance, receive a payment, remind on WhatsApp, and the latest entries of their account. */
export function CustomerScreen({ route }: RootScreenProps<'Customer'>) {
  return useOfflineMode() ? <OfflineCustomer customerId={route.params.customerId} /> : <OnlineCustomer customerId={route.params.customerId} />
}

function OnlineCustomer({ customerId }: { customerId: string }) {
  const { can } = useAuth()
  const ledger = useQuery({
    queryKey: ['customers', 'ledger', customerId, 'mobile'],
    queryFn: () => api.getJson<CustomerLedgerView>(`/api/v1/customers/${customerId}/ledger?page=1&pageSize=20`),
  })

  if (ledger.isPending) return <Loading />
  const data = ledger.data
  if (!data) return <Screen><ErrorBox message={messageOf(ledger.error)} /></Screen>
  const customer = data.customer
  const canCollect = can({ feature: 'SALES', permission: 'sales.payment.collect' })

  return (
    <Screen refreshing={ledger.isRefetching} onRefresh={() => void ledger.refetch()}>
      <Card>
        <Title>{customer.name}</Title>
        {customer.phone ? <Muted>{customer.phone}</Muted> : null}
        <Row label="Balance" value={balanceText(customer.balance)} strong />
        {customer.creditLimit !== null && <Row label="Credit limit" value={formatMoney(customer.creditLimit)} />}
        {customer.creditAvailable !== null && <Row label="Credit left" value={formatMoney(Math.max(0, customer.creditAvailable))} />}
        {customer.gstin ? <Row label="GSTIN" value={customer.gstin} /> : null}
      </Card>

      {canCollect && <ReceivePayment customer={customer} />}
      {canCollect && customer.balance > 0 && <Remind customer={customer} />}

      <Card>
        <Title>Account</Title>
        {data.entries.items.length === 0 ? (
          <Empty icon="bills" message="No entries yet." />
        ) : (
          data.entries.items.map((entry) => (
            <ListItem
              key={entry.id}
              title={`${ledgerLabels[entry.entryType]}${entry.referenceNo ? ` · ${entry.referenceNo}` : ''}`}
              subtitle={`${formatDate(entry.entryDate)} · balance ${formatMoney(entry.balanceAfter)}`}
              right={entry.debit > 0 ? `+ ${formatMoney(entry.debit)}` : `− ${formatMoney(entry.credit)}`}
            />
          ))
        )}
        {data.entries.totalCount > data.entries.items.length && <Muted>Showing the latest {data.entries.items.length}. See all on the web app.</Muted>}
      </Card>
    </Screen>
  )
}

/** Takes money from the customer. It pays their oldest bills first; extra is kept as advance (the server decides). */
function ReceivePayment({ customer }: { customer: CustomerView }) {
  const me = useMe()
  const setup = useBillingSetup()
  const messaging = useMessaging()
  const queryClient = useQueryClient()
  const methods = setup.data?.paymentMethods ?? []
  const [methodId, setMethodId] = useState('')
  const [amountText, setAmountText] = useState('')
  const [reference, setReference] = useState('')
  const [transactionId, setTransactionId] = useState(newTransactionId)
  const method = methods.find((m) => m.id === methodId) ?? methods.find((m) => m.methodType === 'cash') ?? methods[0]
  const value = Number(amountText.replace(/[^\d.]/g, '')) || 0

  const collect = useMutation({
    mutationFn: (body: CollectPaymentRequest) => api.send<PaymentCollected>('POST', '/api/v1/sales/payments', body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['customers'] })
      void queryClient.invalidateQueries({ queryKey: ['sales'] })
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      setAmountText('')
      setReference('')
      setTransactionId(newTransactionId())
    },
  })
  const done = collect.data

  if (methods.length === 0) return null
  const options = { upiId: setup.data?.settings.upiId ?? null, footer: setup.data?.settings.whatsAppFooter ?? null }

  return (
    <Card>
      <Title>Receive payment</Title>
      {customer.balance > 0 && (
        <Button label={`Full amount ${formatMoney(customer.balance)}`} variant="outline" onPress={() => setAmountText(customer.balance.toFixed(2))} />
      )}
      <Field label="Amount received (₹)" value={amountText} onChangeText={setAmountText} keyboardType="decimal-pad" placeholder="0" />
      {methods.length > 1 && method && (
        <Segmented options={methods.slice(0, 4).map((m) => ({ value: m.id, label: m.name }))} value={method.id} onChange={setMethodId} />
      )}
      {method?.requiresReference && <Field label={`${method.name} reference`} value={reference} onChangeText={setReference} autoCapitalize="characters" />}
      <ErrorBox message={collect.error ? messageOf(collect.error) : null} />
      <Button
        label="Save receipt"
        busy={collect.isPending}
        disabled={value <= 0 || !method || (method.requiresReference && !reference.trim())}
        onPress={() =>
          method &&
          collect.mutate({ clientTransactionId: transactionId, customerId: customer.id, paymentMethodId: method.id, amount: value, reference: reference.trim() || null })
        }
      />
      {done && (
        <>
          <Notice tone="success" message={`Receipt ${done.payment.receiptNo} saved: ${formatMoney(done.payment.amount)}. ${balanceText(done.customerBalance)}.`} />
          {messaging?.whatsAppReady && messaging.whatsAppReceiptsAutomatic ? (
            <Muted>The receipt goes to the customer on WhatsApp by itself.</Muted>
          ) : (
            <Button
              label="Send receipt on WhatsApp"
              variant="outline"
              onPress={() =>
                void Linking.openURL(
                  whatsAppUrl(customer.phone, receiptMessage(me.tenant?.displayName ?? '', customer.name, done.payment, done.customerBalance, options)),
                )
              }
            />
          )}
        </>
      )}
    </Card>
  )
}

function Remind({ customer }: { customer: CustomerView }) {
  const me = useMe()
  const setup = useBillingSetup()
  const messaging = useMessaging()
  const send = useMutation({ mutationFn: () => api.send<WhatsAppStatusView>('POST', `/api/v1/customers/${customer.id}/whatsapp-reminder`, { to: null }) })
  const options = { upiId: setup.data?.settings.upiId ?? null, footer: setup.data?.settings.whatsAppFooter ?? null }

  if (messaging?.whatsAppReady && messaging.whatsAppReminders) {
    return (
      <Card>
        <Button label="Remind on WhatsApp" variant="outline" busy={send.isPending} disabled={!customer.phone} onPress={() => send.mutate()} />
        {send.isSuccess && <Notice tone="success" message="Reminder queued: WhatsApp sends it in a moment." />}
        <ErrorBox message={send.error ? messageOf(send.error) : null} />
      </Card>
    )
  }
  return (
    <Button
      label="Remind on WhatsApp"
      variant="outline"
      onPress={() => void Linking.openURL(whatsAppUrl(customer.phone, dueReminderMessage(me.tenant?.displayName ?? '', customer.name, customer.balance, options)))}
    />
  )
}

/** Chooses the customer of the bill in progress, or adds a new one (name and phone) when the user may. */
export function PickCustomerScreen({ navigation }: RootScreenProps<'PickCustomer'>) {
  return useOfflineMode() ? <OfflinePickCustomer onPicked={() => navigation.goBack()} /> : <OnlinePickCustomer navigation={navigation} />
}

function OnlinePickCustomer({ navigation }: { navigation: RootScreenProps<'PickCustomer'>['navigation'] }) {
  const t = useT()
  const bill = useBill()
  const setup = useBillingSetup()
  const queryClient = useQueryClient()
  const [text, setText] = useState('')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const q = useDebounced(text.trim())
  const found = useQuery({
    queryKey: ['customers', 'lookup', q],
    queryFn: () => api.getJson<CustomerPick[]>(`/api/v1/customers/lookup?q=${encodeURIComponent(q)}`),
  })
  const create = useMutation({
    mutationFn: () => api.send<CustomerView>('POST', '/api/v1/customers', { name: name.trim(), phone: phone.trim() || null }),
    onSuccess: (c) => {
      void queryClient.invalidateQueries({ queryKey: ['customers'] })
      pick({ id: c.id, name: c.name, phone: c.phone, gstin: c.gstin, stateCode: c.stateCode, balance: c.balance, creditAvailable: c.creditAvailable, unusedCredit: c.unusedCredit })
    },
  })

  function pick(customer: CustomerPick) {
    bill.setCustomer(customer)
    navigation.goBack()
  }

  return (
    <Screen>
      <Field label={t('Search')} value={text} onChangeText={setText} placeholder={t('Name, phone or GSTIN')} autoCorrect={false} autoFocus />
      <Card>
        {found.isPending ? (
          <Muted>{t('Searching…')}</Muted>
        ) : found.data && found.data.length > 0 ? (
          found.data.map((c) => (
            <ListItem
              key={c.id}
              title={c.name}
              subtitle={[c.phone, c.balance > 0 ? t('owes {amount}', { amount: formatMoney(c.balance) }) : null].filter(Boolean).join(' · ')}
              onPress={() => pick(c)}
            />
          ))
        ) : (
          <Muted>{t('No customer found.')}</Muted>
        )}
      </Card>
      {setup.data?.canManageCustomers &&
        (adding ? (
          <Card>
            <Title>{t('New customer')}</Title>
            <Field label={t('Name')} value={name} onChangeText={setName} />
            <Field label={t('Mobile')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={14} />
            <Muted>{t('Add the credit limit, GSTIN and address on the web app.')}</Muted>
            <ErrorBox message={create.error ? messageOf(create.error) : null} />
            <Button label={t('Add customer')} onPress={() => create.mutate()} busy={create.isPending} disabled={!name.trim()} />
          </Card>
        ) : (
          <Button label={t('New customer')} variant="outline" onPress={() => setAdding(true)} />
        ))}
    </Screen>
  )
}

const styles = sheet(() => ({
  filters: { padding: space.lg, paddingBottom: space.sm, gap: space.sm },
  list: { paddingHorizontal: space.lg, paddingBottom: space.xl * 2 },
}))
