import { formatMoney, type SaleProduct } from '@ims/shared'
import { useNavigation } from '@react-navigation/native'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { useBill, useBillTotals } from '../billContext'
import { searchSaleProducts, useBillingSetup } from '../billing'
import { messageOf } from '../errors'
import { useDebounced } from '../hooks'
import { colors, font, radius, space } from '../theme'
import { Button, Card, Empty, ErrorBox, Field, ListItem, Loading, Muted, Notice, Row, Screen, Segmented, Title } from '../ui'
import { setScanHandler } from '../scan'

/** The billing counter on the phone: scan or search, change quantities, choose the customer, then take payment. */
export function BillScreen() {
  const navigation = useNavigation()
  const setup = useBillingSetup()
  const bill = useBill()
  const totals = useBillTotals(setup.data)
  const [text, setText] = useState('')
  const [scanMessage, setScanMessage] = useState<string | null>(null)
  const q = useDebounced(text.trim())

  // The default warehouse, once the setup is known.
  const setupWarehouses = setup.data?.warehouses
  const warehouses = setupWarehouses ?? []
  const { warehouseId, setWarehouseId } = bill
  useEffect(() => {
    const first = setupWarehouses?.find((w) => w.isDefault) ?? setupWarehouses?.[0]
    if (!warehouseId && first) setWarehouseId(first.id)
  }, [warehouseId, setWarehouseId, setupWarehouses])

  const results = useQuery({
    queryKey: ['sales', 'products', warehouseId, q],
    queryFn: () => searchSaleProducts(warehouseId!, q),
    enabled: !!warehouseId && q.length >= 2,
    staleTime: 30_000,
  })

  function addProduct(product: SaleProduct, unitId?: string | null) {
    if (product.available <= 0) setScanMessage(`${product.name} shows no stock. It is added; the server checks the stock when you save.`)
    bill.add(product, unitId)
    setText('')
  }

  function scan() {
    setScanHandler(async (code) => {
      if (!warehouseId) return
      setScanMessage(null)
      try {
        const found = await searchSaleProducts(warehouseId, code)
        const exact = found.find((p) => p.matchedBarcode === code) ?? (found.length === 1 ? found[0] : undefined)
        if (exact) addProduct(exact, exact.matchedUnitId)
        else {
          setText(code)
          setScanMessage(found.length === 0 ? `No product has the barcode ${code}.` : 'More than one product matches. Choose one below.')
        }
      } catch (error) {
        setScanMessage(messageOf(error))
      }
    })
    navigation.navigate('Scan')
  }

  if (setup.isPending) return <Loading />
  if (setup.error) return <Screen><ErrorBox message={messageOf(setup.error)} /></Screen>

  const result = totals.result
  const interstate = result ? result.igst > 0 : false

  return (
    <Screen>
      {warehouses.length > 1 && warehouses.length <= 3 && warehouseId && (
        <Segmented options={warehouses.map((w) => ({ value: w.id, label: w.name }))} value={warehouseId} onChange={bill.setWarehouseId} />
      )}

      <View style={styles.searchRow}>
        <View style={styles.flex}>
          <Field label="Add product" value={text} onChangeText={setText} placeholder="Type a name or SKU" autoCorrect={false} returnKeyType="search" />
        </View>
        <Button label="Scan" onPress={scan} style={styles.scan} />
      </View>
      {scanMessage && <Notice tone="warning" message={scanMessage} />}

      {q.length >= 2 && (
        <Card>
          {results.isPending ? (
            <Muted>Searching…</Muted>
          ) : results.data && results.data.length > 0 ? (
            results.data.slice(0, 10).map((p) => {
              const unit = p.units.find((u) => u.isDefault) ?? p.units[0]
              return (
                <ListItem
                  key={p.id}
                  title={p.name}
                  subtitle={`${p.sku} · ${p.available} ${unit?.code ?? ''} in stock`}
                  right={formatMoney(unit?.price ?? 0)}
                  onPress={() => addProduct(p, p.matchedUnitId)}
                />
              )
            })
          ) : (
            <Muted>No product found.</Muted>
          )}
        </Card>
      )}

      <Card>
        <View style={styles.headRow}>
          <Title>Bill</Title>
          {bill.lines.length > 0 && (
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                Alert.alert('Clear the bill?', 'All items on this bill will be removed.', [
                  { text: 'Keep', style: 'cancel' },
                  { text: 'Clear', style: 'destructive', onPress: bill.clear },
                ])
              }
            >
              <Text style={styles.link}>Clear</Text>
            </Pressable>
          )}
        </View>
        {bill.lines.length === 0 ? (
          <Empty message="Scan a barcode or search to add products." />
        ) : (
          bill.lines.map((line, index) => {
            const unit = line.product.units.find((u) => u.unitId === line.unitId)
            const fix = (q: number) => Number(q.toFixed(unit?.decimals ?? 0))
            return (
              <View key={line.key} style={styles.line}>
                <View style={styles.flex}>
                  <Text style={styles.lineName} numberOfLines={2}>
                    {line.product.name}
                  </Text>
                  <Muted>
                    {formatMoney(unit?.price ?? 0)} / {unit?.code}
                    {line.discountPercent > 0 ? ` · ${line.discountPercent}% off` : ''}
                  </Muted>
                </View>
                <View style={styles.qty}>
                  <QtyButton label="−" onPress={() => bill.setQuantity(line.key, Math.max(0, fix(line.quantity - 1)))} />
                  <QtyInput value={line.quantity} decimals={unit?.decimals ?? 0} onChange={(q) => bill.setQuantity(line.key, q)} />
                  <QtyButton label="+" onPress={() => bill.setQuantity(line.key, fix(line.quantity + 1))} />
                </View>
                <Text style={styles.lineTotal}>{formatMoney(result?.lines[index]?.lineTotal ?? 0)}</Text>
              </View>
            )
          })
        )}
      </Card>

      {bill.lines.length > 0 && (
        <>
          <Card>
            <Title>Customer</Title>
            {bill.customer ? (
              <>
                <ListItem
                  title={bill.customer.name}
                  subtitle={[bill.customer.phone, bill.customer.balance > 0 ? `owes ${formatMoney(bill.customer.balance)}` : null].filter(Boolean).join(' · ')}
                  right={<Text style={styles.link}>Change</Text>}
                  onPress={() => navigation.navigate('PickCustomer')}
                />
                <Button label="Walk-in customer instead" variant="outline" onPress={() => bill.setCustomer(null)} />
              </>
            ) : (
              <>
                <Muted>Walk-in customer. Type a mobile number to send the bill on WhatsApp.</Muted>
                <Field label="Name (optional)" value={bill.walkInName} onChangeText={(name) => bill.setWalkIn(name, bill.walkInPhone)} />
                <Field label="Mobile / WhatsApp (optional)" value={bill.walkInPhone} onChangeText={(phone) => bill.setWalkIn(bill.walkInName, phone)} keyboardType="phone-pad" maxLength={14} />
                <Button label="Choose a saved customer" variant="outline" onPress={() => navigation.navigate('PickCustomer')} />
              </>
            )}
          </Card>

          <Card>
            <Field
              label="Overall discount (₹)"
              value={bill.billDiscount ? String(bill.billDiscount) : ''}
              onChangeText={(value) => bill.setBillDiscount(Number(value.replace(/[^\d.]/g, '')) || 0)}
              keyboardType="decimal-pad"
              placeholder="0"
            />
            <ErrorBox message={totals.error} />
            {result && (
              <>
                <Row label="Items total" value={formatMoney(result.subtotal)} />
                {result.itemDiscountTotal + result.invoiceDiscount > 0 && <Row label="Discount" value={`− ${formatMoney(result.itemDiscountTotal + result.invoiceDiscount)}`} />}
                {setup.data?.chargeTax &&
                  (interstate ? <Row label="IGST" value={formatMoney(result.igst)} /> : <Row label="CGST + SGST" value={formatMoney(result.cgst + result.sgst)} />)}
                {result.roundOff !== 0 && <Row label="Round off" value={formatMoney(result.roundOff)} />}
                <Row label="Total" value={formatMoney(result.grandTotal)} strong />
              </>
            )}
          </Card>

          <Button label={result ? `Take payment · ${formatMoney(result.grandTotal)}` : 'Take payment'} disabled={!result} onPress={() => navigation.navigate('Payment')} />
        </>
      )}
    </Screen>
  )
}

/** The quantity, typed (0.5 kg) or changed with − and +. Kept as typed until the person leaves the box; 0 removes the line. */
function QtyInput({ value, decimals, onChange }: { value: number; decimals: number; onChange: (quantity: number) => void }) {
  const [text, setText] = useState<string | null>(null)
  const commit = () => {
    if (text === null) return
    const typed = Number(text.replace(',', '.'))
    if (Number.isFinite(typed) && typed >= 0) onChange(Number(typed.toFixed(decimals)))
    setText(null)
  }
  return (
    <TextInput
      accessibilityLabel="Quantity"
      value={text ?? String(value)}
      onChangeText={setText}
      onEndEditing={commit}
      onSubmitEditing={commit}
      keyboardType={decimals > 0 ? 'decimal-pad' : 'number-pad'}
      selectTextOnFocus
      style={styles.qtyText}
    />
  )
}

function QtyButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label === '+' ? 'One more' : 'One less'} onPress={onPress} style={({ pressed }) => [styles.qtyButton, pressed && { opacity: 0.6 }]}>
      <Text style={styles.qtyButtonText}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  searchRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  scan: { minWidth: 80 },
  headRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link: { color: colors.primary, fontWeight: '600', fontSize: font.body },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  lineName: { fontSize: font.body, fontWeight: '600', color: colors.text },
  qty: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  qtyButton: { width: 36, height: 36, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  qtyButtonText: { fontSize: 20, fontWeight: '700', color: colors.primary },
  qtyText: { minWidth: 44, minHeight: 36, paddingVertical: 0, textAlign: 'center', fontSize: font.body, fontWeight: '700', color: colors.text, borderBottomWidth: 1, borderBottomColor: colors.border },
  lineTotal: { minWidth: 78, textAlign: 'right', fontSize: font.body, fontWeight: '600', color: colors.text },
})
