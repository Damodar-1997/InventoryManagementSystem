import { formatMoney, type CustomerPick } from '@ims/shared'
import { useNavigation } from '@react-navigation/native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { FlatList, View } from 'react-native'
import { useAuth, useMe } from '../authContext'
import { useBill } from '../billContext'
import { useBillingSetup } from '../billing'
import { messageOf } from '../errors'
import { useDebounced } from '../hooks'
import { addOfflineCustomer, saveOfflinePayment } from '../offline/actions'
import { localCustomer, searchLocalCustomers, toPick } from '../offline/store'
import { useSyncState } from '../offline/sync'
import { newTransactionId } from '../session'
import { sheet, space } from '../theme'
import { Badge, Button, Card, Empty, ErrorBox, Field, ListItem, Loading, Muted, Notice, Row, Screen, Segmented, Title, ListScreen } from '../ui'
import { useT } from '../i18n'

function balanceText(balance: number): string {
  if (balance > 0) return `${formatMoney(balance)} due`
  if (balance < 0) return `${formatMoney(-balance)} advance`
  return 'Settled'
}

function OfflineNote() {
  const t = useT()
  return <Notice tone="warning" message={t('No internet: showing the copy saved on this phone. Balances include what was done here.')} />
}

export function OfflineCustomersList() {
  const navigation = useNavigation()
  const [text, setText] = useState('')
  const q = useDebounced(text.trim())
  const sync = useSyncState()
  const list = useQuery({ queryKey: ['offline', 'customers', q, sync.counts], queryFn: () => searchLocalCustomers(q, 100) })
  return (
    <ListScreen>
      <View style={styles.filters}>
        <OfflineNote />
        <Field label="Search" value={text} onChangeText={setText} placeholder="Name or phone" autoCorrect={false} />
      </View>
      <FlatList
        data={list.data ?? []}
        keyExtractor={(row) => row.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={list.isPending ? <Loading /> : <Empty icon="customers" message="No customers found." />}
        renderItem={({ item }) => (
          <ListItem
            title={item.name}
            subtitle={item.local ? `${item.phone ?? ''} · added on this phone` : item.phone}
            right={<Badge label={balanceText(item.currentBalance)} tone={item.currentBalance > 0 ? 'warning' : item.currentBalance < 0 ? 'success' : 'neutral'} />}
            onPress={() => navigation.navigate('Customer', { customerId: item.id, name: item.name })}
          />
        )}
      />
    </ListScreen>
  )
}

/** One customer offline: the saved balance, and receiving a payment (sent to the server later). */
export function OfflineCustomer({ customerId }: { customerId: string }) {
  const me = useMe()
  const { can } = useAuth()
  const setup = useBillingSetup()
  const queryClient = useQueryClient()
  const customer = useQuery({ queryKey: ['offline', 'customer', customerId], queryFn: () => localCustomer(customerId) })
  const methods = setup.data?.paymentMethods ?? []
  const [methodId, setMethodId] = useState('')
  const [amountText, setAmountText] = useState('')
  const [reference, setReference] = useState('')
  const [transactionId, setTransactionId] = useState(newTransactionId)
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const method = methods.find((m) => m.id === methodId) ?? methods.find((m) => m.methodType === 'cash') ?? methods[0]
  const value = Number(amountText.replace(/[^\d.]/g, '')) || 0

  if (customer.isPending) return <Loading />
  const c = customer.data
  if (!c) return <Screen><ErrorBox message="This customer is not saved on the phone. Connect to the internet to see them." /></Screen>

  async function receive() {
    if (!method || !me.tenant || !c) return
    setBusy(true)
    setError(null)
    try {
      await saveOfflinePayment({
        tenantId: me.tenant.id,
        userId: me.user.id,
        transactionId,
        customer: { id: c.id, name: c.name },
        paymentMethodId: method.id,
        amount: value,
        reference: reference.trim() || null,
      })
      setSaved(`${formatMoney(value)} saved on this phone. It is sent to the server when the internet is back.`)
      setAmountText('')
      setReference('')
      setTransactionId(newTransactionId())
      void queryClient.invalidateQueries({ queryKey: ['offline'] })
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen>
      <OfflineNote />
      <Card>
        <Title>{c.name}</Title>
        {c.phone ? <Muted>{c.phone}</Muted> : null}
        <Row label="Balance" value={balanceText(c.currentBalance)} strong />
        {c.creditLimit !== null && <Row label="Credit limit" value={formatMoney(c.creditLimit)} />}
      </Card>
      {can({ feature: 'SALES', permission: 'sales.payment.collect' }) && methods.length > 0 && (
        <Card>
          <Title>Receive payment</Title>
          {c.currentBalance > 0 && <Button label={`Full amount ${formatMoney(c.currentBalance)}`} variant="outline" onPress={() => setAmountText(c.currentBalance.toFixed(2))} />}
          <Field label="Amount received (₹)" value={amountText} onChangeText={setAmountText} keyboardType="decimal-pad" placeholder="0" />
          {methods.length > 1 && method && <Segmented options={methods.slice(0, 4).map((m) => ({ value: m.id, label: m.name }))} value={method.id} onChange={setMethodId} />}
          {method?.requiresReference && <Field label={`${method.name} reference`} value={reference} onChangeText={setReference} autoCapitalize="characters" />}
          <ErrorBox message={error} />
          <Button label="Save receipt" busy={busy} disabled={value <= 0 || !method || (method.requiresReference && !reference.trim())} onPress={() => void receive()} />
          {saved && <Notice tone="success" message={saved} />}
        </Card>
      )}
    </Screen>
  )
}

/** Choosing the bill's customer offline, or adding a new one (name and mobile) that is created on the server later. */
export function OfflinePickCustomer({ onPicked }: { onPicked: () => void }) {
  const t = useT()
  const me = useMe()
  const bill = useBill()
  const setup = useBillingSetup()
  const [text, setText] = useState('')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [error, setError] = useState<string | null>(null)
  const q = useDebounced(text.trim())
  const found = useQuery({ queryKey: ['offline', 'customers', 'pick', q], queryFn: () => searchLocalCustomers(q, 25) })

  function pick(customer: CustomerPick) {
    bill.setCustomer(customer)
    onPicked()
  }

  async function add() {
    if (!me.tenant) return
    try {
      pick(await addOfflineCustomer({ tenantId: me.tenant.id, userId: me.user.id, name: name.trim(), phone: phone.trim() || null }))
    } catch (e) {
      setError(messageOf(e))
    }
  }

  return (
    <Screen>
      <OfflineNote />
      <Field label={t('Search')} value={text} onChangeText={setText} placeholder={t('Name or phone')} autoCorrect={false} autoFocus />
      <Card>
        {found.isPending ? (
          <Muted>{t('Searching…')}</Muted>
        ) : found.data && found.data.length > 0 ? (
          found.data.map((c) => (
            <ListItem
              key={c.id}
              title={c.name}
              subtitle={[c.phone, c.currentBalance > 0 ? t('owes {amount}', { amount: formatMoney(c.currentBalance) }) : null].filter(Boolean).join(' · ')}
              onPress={() => pick(toPick(c))}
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
            <Muted>{t('A customer added offline pays the bill in full. Add a credit limit later on the web app.')}</Muted>
            <ErrorBox message={error} />
            <Button label={t('Add customer')} onPress={() => void add()} disabled={!name.trim()} />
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
