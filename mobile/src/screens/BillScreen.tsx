import { formatMoney, type SaleProduct } from '@ims/shared'
import { useNavigation } from '@react-navigation/native'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { Alert, Animated, FlatList, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native'
import { useBill, useBillTotals, type BillLine } from '../billContext'
import { browseSaleProducts, searchSaleProducts, useBillingSetup } from '../billing'
import { loadErrorOf, messageOf } from '../errors'
import { useDebounced } from '../hooks'
import { ProductPicture } from '../ProductPicture'
import { colors, font, radius, space } from '../theme'
import { Button, Card, Empty, ErrorBox, Field, ListItem, ListScreen, Loading, Muted, Notice, Row, Screen, Segmented, Title } from '../ui'
import { useKeyboardReveal } from '../keyboard'
import { haptic } from '../haptics'
import { setScanHandler } from '../scan'
import { useOfflineSession } from '../authContext'
import { useOnline } from '../offline/network'
import { useSyncState } from '../offline/sync'
import { useT } from '../i18n'

const gap = space.sm

/**
 * The billing counter on the phone, like the web one: search or scan at the top, category chips, and a grid of product
 * pictures to tap. The bar at the bottom opens the bill (customer, discount, payment).
 */
export function BillScreen() {
  const t = useT()
  const navigation = useNavigation()
  const setup = useBillingSetup()
  const bill = useBill()
  const totals = useBillTotals(setup.data)
  const { width } = useWindowDimensions()
  const [text, setText] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [holding, setHolding] = useState<SaleProduct | null>(null)
  const q = useDebounced(text.trim())
  const searching = q.length >= 2
  const online = useOnline()
  const offlineSession = useOfflineSession()
  const sync = useSyncState()
  const offline = !online || offlineSession

  // The default warehouse, once the setup is known.
  const setupWarehouses = setup.data?.warehouses
  const warehouses = setupWarehouses ?? []
  const { warehouseId, setWarehouseId } = bill
  useEffect(() => {
    const first = setupWarehouses?.find((w) => w.isDefault) ?? setupWarehouses?.[0]
    if (!warehouseId && first) setWarehouseId(first.id)
  }, [warehouseId, setWarehouseId, setupWarehouses])

  const products = useQuery({
    queryKey: searching ? ['sales', 'products', warehouseId, q, offline] : ['sales', 'browse', warehouseId, category, offline],
    queryFn: () => (searching ? searchSaleProducts(warehouseId!, q) : browseSaleProducts(warehouseId!, category)),
    enabled: !!warehouseId,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })

  // Each tile shows and changes the quantity of its product's first line on the bill.
  const lineFor = useMemo(() => {
    const map = new Map<string, BillLine>()
    for (const line of bill.lines) if (!map.has(line.product.id)) map.set(line.product.id, line)
    return map
  }, [bill.lines])

  function addProduct(product: SaleProduct, unitId?: string | null, quantity = 1) {
    if (product.trackingMode === 'serial' && offline) {
      haptic.warn()
      setMessage(t('{name} needs its serial numbers chosen, which needs the internet.', { name: product.name }))
      return
    }
    setMessage(product.available <= 0 ? t('{name} shows no stock. It is added; the server checks the stock when you save.', { name: product.name }) : null)
    if (product.available <= 0) haptic.warn()
    else haptic.tap()
    bill.add(product, unitId, quantity)
  }

  function scan() {
    setScanHandler(async (code) => {
      if (!warehouseId) return
      setMessage(null)
      try {
        const found = await searchSaleProducts(warehouseId, code)
        const exact = found.find((p) => p.matchedBarcode === code) ?? (found.length === 1 ? found[0] : undefined)
        if (exact) addProduct(exact, exact.matchedUnitId)
        else {
          setText(code)
          setMessage(found.length === 0 ? t('No product has the barcode {code}.', { code }) : t('More than one product matches. Tap the right one.'))
        }
      } catch (error) {
        setMessage(messageOf(error))
      }
    })
    navigation.navigate('Scan')
  }

  if (setup.isPending) return <Loading />
  if (setup.error) return <Screen><ErrorBox message={messageOf(setup.error)} /></Screen>

  const categories = setup.data?.categories ?? []
  const items = products.data ?? []
  const tileWidth = (width - space.lg * 2 - gap) / 2
  const result = totals.result
  const count = bill.lines.length

  const header = (
    <View style={styles.header}>
      {offline && (
        <Notice
          tone="warning"
          message={
            sync.offlineReady
              ? t('No internet: prices and stock are from the copy saved on this phone. Bills are saved here and sent later.')
              : t('No internet, and this phone has no saved products yet. Connect once to bill offline.')
          }
        />
      )}
      {warehouses.length > 1 && warehouses.length <= 3 && warehouseId && (
        <Segmented options={warehouses.map((w) => ({ value: w.id, label: w.name }))} value={warehouseId} onChange={bill.setWarehouseId} />
      )}
      <View style={styles.searchRow}>
        <View style={styles.flex}>
          <TextInput
            accessibilityLabel={t('Search a product')}
            value={text}
            onChangeText={(value) => {
              setText(value)
              setMessage(null)
            }}
            placeholder={t('Search by name, SKU, brand, model…')}
            placeholderTextColor={colors.muted}
            autoCorrect={false}
            returnKeyType="search"
            style={styles.search}
          />
          {text !== '' && (
            <Pressable accessibilityRole="button" accessibilityLabel={t('Clear search')} onPress={() => setText('')} style={styles.clearSearch} hitSlop={8}>
              <Text style={styles.clearSearchText}>✕</Text>
            </Pressable>
          )}
        </View>
        <Button label={t('Scan')} onPress={scan} style={styles.scan} />
      </View>
      {message && <Notice tone="warning" message={message} />}
      {categories.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
          <Chip label={t('All')} active={!searching && category === null} onPress={() => { setCategory(null); setText('') }} />
          {categories.map((c) => (
            <Chip key={c.id} label={`${c.name} ${c.productCount}`} active={!searching && category === c.id} onPress={() => { setCategory(c.id); setText('') }} />
          ))}
        </ScrollView>
      )}
      {searching ? <Muted>{t('Results for “{text}”', { text: q })}</Muted> : <Muted>{t('Tap a product to add one. Hold it to type the quantity.')}</Muted>}
    </View>
  )

  return (
    <ListScreen>
      <FlatList
        data={items}
        keyExtractor={(p) => p.id}
        numColumns={2}
        columnWrapperStyle={styles.column}
        contentContainerStyle={[styles.list, count > 0 && styles.listWithBar]}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={header}
        refreshing={products.isRefetching}
        onRefresh={() => void products.refetch()}
        style={products.isPlaceholderData && styles.faded}
        ListEmptyComponent={
          products.isPending ? (
            <Muted>{t('Loading products…')}</Muted>
          ) : products.error ? (
            <ErrorBox message={loadErrorOf(products.error)} />
          ) : (
            <Empty message={searching ? t('No product matches.') : t('No active products here yet. Add them on the web under Products.')} />
          )
        }
        renderItem={({ item }) => {
          const line = lineFor.get(item.id)
          return (
            <ProductTile
              product={item}
              width={tileWidth}
              line={line}
              onAdd={() => addProduct(item)}
              onHold={() => {
                haptic.select()
                setHolding(item)
              }}
              onQuantity={(quantity) => (line ? bill.setQuantity(line.key, quantity) : quantity > 0 && addProduct(item))}
            />
          )
        }}
      />
      {count > 0 && (
        <CartBar
          count={count}
          pieces={bill.lines.reduce((sum, l) => sum + l.quantity, 0)}
          total={result?.grandTotal ?? null}
          onOpen={() => navigation.navigate('Cart')}
          onPay={() => navigation.navigate('Payment')}
        />
      )}
      {holding && (
        <QuantitySheet
          product={holding}
          line={lineFor.get(holding.id)}
          onClose={() => setHolding(null)}
          onDone={(quantity) => {
            const line = lineFor.get(holding.id)
            if (line) {
              haptic.tap()
              bill.setQuantity(line.key, quantity)
            } else if (quantity > 0) addProduct(holding, null, quantity)
            setHolding(null)
          }}
        />
      )}
    </ListScreen>
  )
}

/**
 * The bar that stays at the bottom while products are added: how many and the total (it bumps when it changes). Tapping
 * the left part opens the bill (customer, discount); Take payment goes straight to payment for a walk-in customer.
 */
function CartBar({ count, pieces, total, onOpen, onPay }: { count: number; pieces: number; total: number | null; onOpen: () => void; onPay: () => void }) {
  const t = useT()
  const bump = useState(() => new Animated.Value(1))[0]
  const shown = useState(() => new Animated.Value(0))[0]

  useEffect(() => {
    Animated.timing(shown, { toValue: 1, duration: 180, useNativeDriver: true }).start()
  }, [shown])
  useEffect(() => {
    bump.setValue(1.08)
    Animated.spring(bump, { toValue: 1, friction: 5, tension: 180, useNativeDriver: true }).start()
  }, [pieces, bump])

  const items = t(count === 1 ? '{n} item' : '{n} items', { n: count })
  return (
    <Animated.View style={[styles.bar, { opacity: shown, transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) }] }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t('View bill')}, ${items}${total !== null ? `, ${formatMoney(total)}` : ''}`}
        onPress={onOpen}
        style={({ pressed }) => [styles.barLeft, pressed && styles.pressed]}
        hitSlop={6}
      >
        <Text style={styles.barCount}>{items} · {t('View bill')} ›</Text>
        <Animated.Text style={[styles.barTotal, { transform: [{ scale: bump }] }]}>{total !== null ? formatMoney(total) : '…'}</Animated.Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('Take payment')}
        disabled={total === null}
        onPress={onPay}
        style={({ pressed }) => [styles.barPay, pressed && styles.pressed, total === null && styles.faded]}
      >
        <Text style={styles.barPayText}>{t('Take payment')} →</Text>
      </Pressable>
    </Animated.View>
  )
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} style={[styles.chip, active && styles.chipActive]}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  )
}

/**
 * One product: its picture, name, price and stock. Tapping the tile adds one (it pops and the phone vibrates); holding
 * it opens the quantity box. Once on the bill, the − quantity + row below changes it too.
 */
function ProductTile({ product, width, line, onAdd, onHold, onQuantity }: {
  product: SaleProduct
  width: number
  line: BillLine | undefined
  onAdd: () => void
  onHold: () => void
  onQuantity: (quantity: number) => void
}) {
  const t = useT()
  const unit = product.units.find((u) => u.isDefault) ?? product.units[0]
  const lineUnit = line ? product.units.find((u) => u.unitId === line.unitId) : undefined
  const decimals = (lineUnit ?? unit)?.decimals ?? 0
  const fix = (value: number) => Number(value.toFixed(decimals))
  const out = product.available <= 0
  const scale = useState(() => new Animated.Value(1))[0]
  const pop = () => {
    scale.setValue(0.93)
    Animated.spring(scale, { toValue: 1, friction: 4, tension: 160, useNativeDriver: true }).start()
  }

  return (
    <Animated.View style={[styles.tile, { width, transform: [{ scale }] }, line && styles.tileOnBill]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('{name}, {price} per {unit}', { name: product.name, price: formatMoney(unit?.price ?? 0), unit: unit?.code ?? '' })}
        accessibilityHint={t('Tap to add one. Hold to type the quantity.')}
        onPress={() => {
          pop()
          onAdd()
        }}
        onLongPress={onHold}
        delayLongPress={350}
        android_ripple={{ color: colors.primarySoft }}
      >
        <View>
          <ProductPicture productId={product.id} imageId={product.imageId} name={product.name} style={styles.picture} />
          {out && <Text style={styles.out}>{t('Out of stock')}</Text>}
          {line && <Text style={styles.onBill}>{line.quantity}</Text>}
        </View>
        <View style={styles.tileBody}>
          <Text style={styles.tileName} numberOfLines={2}>
            {product.name}
          </Text>
          {(product.brand || product.model) && (
            <Text style={styles.brand} numberOfLines={1}>
              {[product.brand, product.model].filter(Boolean).join(' · ')}
            </Text>
          )}
          <Text style={styles.price}>
            {formatMoney(unit?.price ?? 0)} <Text style={styles.perUnit}>/ {unit?.code}</Text>
          </Text>
          {!out && <Text style={styles.stock}>{t('{qty} in stock', { qty: product.available })}</Text>}
        </View>
      </Pressable>
      <View style={styles.tileFoot}>
        {line ? (
          <View style={styles.qty}>
            <QtyButton label="−" name={product.name} onPress={() => onQuantity(Math.max(0, fix(line.quantity - 1)))} />
            <QtyInput value={line.quantity} decimals={decimals} name={product.name} onChange={onQuantity} wide />
            <QtyButton label="+" name={product.name} onPress={() => onQuantity(fix(line.quantity + 1))} />
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Add {name} to the bill', { name: product.name })}
            onPress={() => {
              pop()
              onAdd()
            }}
            onLongPress={onHold}
            style={({ pressed }) => [styles.add, pressed && styles.pressed]}
          >
            <Text style={styles.addText}>+ {t('Add')}</Text>
          </Pressable>
        )}
      </View>
    </Animated.View>
  )
}

/**
 * The quantity box, opened by holding a product: type the quantity (0.5 kg) or tap a quick number. Slides up from the
 * bottom, so the thumb reaches it. 0 or Remove takes the product off the bill.
 */
function QuantitySheet({ product, line, onClose, onDone }: { product: SaleProduct; line: BillLine | undefined; onClose: () => void; onDone: (quantity: number) => void }) {
  const t = useT()
  const unit = (line ? product.units.find((u) => u.unitId === line.unitId) : undefined) ?? product.units.find((u) => u.isDefault) ?? product.units[0]
  const decimals = unit?.decimals ?? 0
  const [text, setText] = useState(line ? String(line.quantity) : '')
  const typed = Number(text.replace(',', '.'))
  const valid = text.trim() !== '' && Number.isFinite(typed) && typed >= 0
  const done = (quantity: number) => onDone(Number(quantity.toFixed(decimals)))

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      {/* The pop-up is its own window: 'padding' keeps the box above the keyboard on Android too. */}
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
      <Pressable style={styles.sheetBackdrop} onPress={onClose} accessibilityLabel={t('Close')} />
      <View style={styles.sheet}>
        <View style={styles.sheetHandle} />
        <View style={styles.sheetHead}>
          <ProductPicture productId={product.id} imageId={product.imageId} name={product.name} size="small" style={styles.lineImage} />
          <View style={styles.flex}>
            <Text style={styles.lineName} numberOfLines={2}>{product.name}</Text>
            <Muted>{formatMoney(unit?.price ?? 0)} / {unit?.code}</Muted>
          </View>
        </View>
        <Field
          label={t('Quantity ({unit})', { unit: unit?.code ?? '' })}
          value={text}
          onChangeText={setText}
          keyboardType={decimals > 0 ? 'decimal-pad' : 'number-pad'}
          autoFocus
          selectTextOnFocus
          onSubmitEditing={() => valid && done(typed)}
        />
        <View style={styles.quick}>
          {[1, 2, 3, 5, 10].map((n) => (
            <Pressable
              key={n}
              accessibilityRole="button"
              accessibilityLabel={t('{n} of {name}', { n, name: product.name })}
              onPress={() => {
                haptic.select()
                done(n)
              }}
              style={({ pressed }) => [styles.quickChip, pressed && styles.pressed]}
            >
              <Text style={styles.quickText}>{n}</Text>
            </Pressable>
          ))}
        </View>
        {valid && unit ? <Muted>{t('Total {amount}', { amount: formatMoney(typed * unit.price) })}</Muted> : null}
        <View style={styles.sheetActions}>
          {line ? <Button label={t('Remove')} variant="outline" onPress={() => done(0)} style={styles.flex} /> : null}
          <Button label={t('Done')} onPress={() => (valid ? done(typed) : onClose())} style={styles.flex} />
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

/** The bill being made: its items, the customer, the discount and the totals, then payment. */
export function CartScreen() {
  const t = useT()
  const navigation = useNavigation()
  const setup = useBillingSetup()
  const bill = useBill()
  const totals = useBillTotals(setup.data)
  const result = totals.result
  const interstate = result ? result.igst > 0 : false

  if (bill.lines.length === 0)
    return (
      <Screen>
        <Empty message={t('The bill is empty.')} />
        <Button label={t('Add products')} onPress={() => navigation.goBack()} />
      </Screen>
    )

  return (
    <Screen>
      <Card>
        <View style={styles.headRow}>
          <Title>{t('Items')}</Title>
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              Alert.alert(t('Clear the bill?'), t('All items on this bill will be removed.'), [
                { text: t('Keep'), style: 'cancel' },
                { text: t('Clear'), style: 'destructive', onPress: bill.clear },
              ])
            }
          >
            <Text style={styles.link}>{t('Clear')}</Text>
          </Pressable>
        </View>
        {bill.lines.map((line, index) => {
          const unit = line.product.units.find((u) => u.unitId === line.unitId)
          const fix = (q: number) => Number(q.toFixed(unit?.decimals ?? 0))
          return (
            <View key={line.key} style={styles.line}>
              <ProductPicture productId={line.product.id} imageId={line.product.imageId} name={line.product.name} size="small" style={styles.lineImage} />
              <View style={styles.flex}>
                <Text style={styles.lineName} numberOfLines={2}>
                  {line.product.name}
                </Text>
                <Muted>
                  {formatMoney(unit?.price ?? 0)} / {unit?.code}
                  {line.discountPercent > 0 ? ` · ${t('{n}% off', { n: line.discountPercent })}` : ''}
                </Muted>
                <View style={styles.lineFoot}>
                  <View style={styles.qty}>
                    <QtyButton label="−" name={line.product.name} onPress={() => bill.setQuantity(line.key, Math.max(0, fix(line.quantity - 1)))} />
                    <QtyInput value={line.quantity} decimals={unit?.decimals ?? 0} name={line.product.name} onChange={(q) => bill.setQuantity(line.key, q)} />
                    <QtyButton label="+" name={line.product.name} onPress={() => bill.setQuantity(line.key, fix(line.quantity + 1))} />
                  </View>
                  <Text style={styles.lineTotal}>{formatMoney(result?.lines[index]?.lineTotal ?? 0)}</Text>
                </View>
              </View>
            </View>
          )
        })}
        <Pressable accessibilityRole="button" onPress={() => navigation.goBack()} style={styles.more}>
          <Text style={styles.link}>+ {t('Add more products')}</Text>
        </Pressable>
      </Card>

      <Card>
        <Title>{t('Customer')}</Title>
        {bill.customer ? (
          <>
            <ListItem
              title={bill.customer.name}
              subtitle={[bill.customer.phone, bill.customer.balance > 0 ? t('owes {amount}', { amount: formatMoney(bill.customer.balance) }) : null].filter(Boolean).join(' · ')}
              right={<Text style={styles.link}>{t('Change')}</Text>}
              onPress={() => navigation.navigate('PickCustomer')}
            />
            <Button label={t('Walk-in customer instead')} variant="outline" onPress={() => bill.setCustomer(null)} />
          </>
        ) : (
          <>
            <Muted>{t('Walk-in customer. Type a mobile number to send the bill on WhatsApp.')}</Muted>
            <Field label={t('Name (optional)')} value={bill.walkInName} onChangeText={(name) => bill.setWalkIn(name, bill.walkInPhone)} />
            <Field
              label={t('Mobile / WhatsApp (optional)')}
              value={bill.walkInPhone}
              onChangeText={(phone) => bill.setWalkIn(bill.walkInName, phone)}
              keyboardType="phone-pad"
              maxLength={14}
            />
            <Button label={t('Choose a saved customer')} variant="outline" onPress={() => navigation.navigate('PickCustomer')} />
          </>
        )}
      </Card>

      <Card>
        <Field
          label={t('Overall discount (₹)')}
          value={bill.billDiscount ? String(bill.billDiscount) : ''}
          onChangeText={(value) => bill.setBillDiscount(Number(value.replace(/[^\d.]/g, '')) || 0)}
          keyboardType="decimal-pad"
          placeholder="0"
        />
        <ErrorBox message={totals.error} />
        {result && (
          <>
            <Row label={t('Items total')} value={formatMoney(result.subtotal)} />
            {result.itemDiscountTotal + result.invoiceDiscount > 0 && <Row label={t('Discount')} value={`− ${formatMoney(result.itemDiscountTotal + result.invoiceDiscount)}`} />}
            {setup.data?.chargeTax &&
              (interstate ? <Row label="IGST" value={formatMoney(result.igst)} /> : <Row label="CGST + SGST" value={formatMoney(result.cgst + result.sgst)} />)}
            {result.roundOff !== 0 && <Row label={t('Round off')} value={formatMoney(result.roundOff)} />}
            <Row label={t('Total')} value={formatMoney(result.grandTotal)} strong />
          </>
        )}
      </Card>

      <Button
        label={result ? `${t('Take payment')} · ${formatMoney(result.grandTotal)}` : t('Take payment')}
        disabled={!result}
        onPress={() => navigation.navigate('Payment')}
      />
    </Screen>
  )
}

/** The quantity, typed (0.5 kg) or changed with − and +. Kept as typed until the person leaves the box; 0 removes the line. */
function QtyInput({ value, decimals, name, wide, onChange }: { value: number; decimals: number; name: string; wide?: boolean; onChange: (quantity: number) => void }) {
  const t = useT()
  const [text, setText] = useState<string | null>(null)
  const reveal = useKeyboardReveal()
  const commit = () => {
    if (text === null) return
    const typed = Number(text.replace(',', '.'))
    if (Number.isFinite(typed) && typed >= 0) onChange(Number(typed.toFixed(decimals)))
    setText(null)
  }
  return (
    <TextInput
      accessibilityLabel={t('Quantity of {name}', { name })}
      value={text ?? String(value)}
      onChangeText={setText}
      onEndEditing={commit}
      onSubmitEditing={commit}
      onFocus={reveal}
      keyboardType={decimals > 0 ? 'decimal-pad' : 'number-pad'}
      selectTextOnFocus
      style={[styles.qtyText, wide && styles.flex]}
    />
  )
}

function QtyButton({ label, name, onPress }: { label: string; name: string; onPress: () => void }) {
  const t = useT()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label === '+' ? t('One more {name}', { name }) : t('One less {name}', { name })}
      onPress={onPress}
      style={({ pressed }) => [styles.qtyButton, pressed && styles.pressed]}
    >
      <Text style={styles.qtyButtonText}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.6 },
  faded: { opacity: 0.6 },
  list: { padding: space.lg, gap },
  listWithBar: { paddingBottom: 96 },
  column: { gap },
  header: { gap: space.md, marginBottom: space.xs },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  search: {
    minHeight: 48,
    paddingHorizontal: space.md,
    paddingRight: 40,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    fontSize: font.body,
    color: colors.text,
  },
  clearSearch: { position: 'absolute', right: 12, top: 0, bottom: 0, justifyContent: 'center' },
  clearSearchText: { fontSize: 16, color: colors.muted },
  scan: { minWidth: 80 },
  chips: { gap: space.sm, paddingRight: space.lg },
  chip: { minHeight: 40, paddingHorizontal: space.lg, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, justifyContent: 'center' },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: font.body, fontWeight: '600', color: colors.text },
  chipTextActive: { color: colors.white },
  tile: { borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, overflow: 'hidden' },
  tileOnBill: { borderColor: colors.primary, borderWidth: 2 },
  picture: { width: '100%', aspectRatio: 4 / 3 },
  out: { position: 'absolute', left: space.sm, bottom: space.sm, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: 'hidden', backgroundColor: colors.danger, color: colors.white, fontSize: 12, fontWeight: '600' },
  onBill: { position: 'absolute', right: space.sm, top: space.sm, minWidth: 28, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.primary, color: colors.white, textAlign: 'center', fontSize: 13, fontWeight: '700' },
  tileBody: { paddingHorizontal: space.sm, paddingTop: space.sm, gap: 2 },
  tileName: { minHeight: 38, fontSize: 14, lineHeight: 19, fontWeight: '600', color: colors.text },
  brand: { fontSize: 12, color: colors.muted },
  price: { fontSize: font.body, fontWeight: '700', color: colors.text },
  perUnit: { fontSize: 12, fontWeight: '400', color: colors.muted },
  stock: { fontSize: 12, color: colors.muted },
  tileFoot: { padding: space.sm },
  add: { minHeight: 40, borderRadius: radius.sm, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  addText: { color: colors.white, fontSize: font.body, fontWeight: '700' },
  bar: {
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    bottom: space.lg,
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingLeft: space.lg,
    paddingRight: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  barLeft: { flex: 1, paddingVertical: space.sm },
  barCount: { color: colors.white, fontSize: font.small, opacity: 0.9 },
  barTotal: { color: colors.white, fontSize: font.title, fontWeight: '700', alignSelf: 'flex-start' },
  barPay: { minHeight: 44, paddingHorizontal: space.lg, borderRadius: radius.sm, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  barPayText: { color: colors.primary, fontSize: font.body, fontWeight: '700' },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: { gap: space.md, padding: space.lg, paddingBottom: space.xl, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, backgroundColor: colors.card },
  sheetHandle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  sheetActions: { flexDirection: 'row', gap: space.sm },
  quick: { flexDirection: 'row', gap: space.sm },
  quickChip: { flex: 1, minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  quickText: { fontSize: font.title, fontWeight: '700', color: colors.primary },
  headRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link: { color: colors.primary, fontWeight: '600', fontSize: font.body },
  more: { paddingVertical: space.sm },
  line: { flexDirection: 'row', gap: space.md, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  lineImage: { width: 56, height: 56, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  lineName: { fontSize: font.body, fontWeight: '600', color: colors.text },
  lineFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.xs },
  qty: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  qtyButton: { width: 36, height: 36, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  qtyButtonText: { fontSize: 20, fontWeight: '700', color: colors.primary },
  qtyText: { minWidth: 44, minHeight: 36, paddingVertical: 0, textAlign: 'center', fontSize: font.body, fontWeight: '700', color: colors.text, borderBottomWidth: 1, borderBottomColor: colors.border },
  lineTotal: { minWidth: 78, textAlign: 'right', fontSize: font.body, fontWeight: '600', color: colors.text },
})
