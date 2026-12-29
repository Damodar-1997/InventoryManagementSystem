import type { AdjustmentView, CreateAdjustmentRequest, PagedResult, ProductDetail, StockRow, TrackingMode, WarehouseView } from '@ims/shared'
import { useNavigation } from '@react-navigation/native'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native'
import { useAuth } from '../authContext'
import { fieldErrorsOf, loadErrorOf, messageOf } from '../errors'
import { useDebounced } from '../hooks'
import type { RootScreenProps } from '../navigation'
import { useOnline } from '../offline/network'
import { ProductPicture } from '../ProductPicture'
import { setScanHandler } from '../scan'
import { api, newTransactionId } from '../session'
import { allowedStockChanges, isIncoming, needsReason, stockChangeHints, stockChangeLabels, type StockChangeType } from '../stock'
import { colors, font, radius, sheet, space } from '../theme'
import { Button, Card, Chips, Empty, ErrorBox, Field, Loading, Muted, Notice, Screen, Segmented, Title } from '../ui'

/** A product on the list being recorded. */
interface Line {
  productId: string
  name: string
  imageId: string | null
  brand: string | null
  model: string | null
  unitCode: string
  trackingMode: TrackingMode
  quantity: string
  cost: string
  batchNo: string
  expiry: string
}

const gap = space.sm

/** "Samsung · Galaxy S24", or null when the product has neither. */
const brandModel = (p: { brand?: string | null; model?: string | null }) => [p.brand, p.model].filter(Boolean).join(' · ') || null

function lineOf(p: { productId: string; name: string; imageId: string | null; brand?: string | null; model?: string | null; unitCode: string; trackingMode: TrackingMode }): Line {
  return { productId: p.productId, name: p.name, imageId: p.imageId, brand: p.brand ?? null, model: p.model ?? null, unitCode: p.unitCode, trackingMode: p.trackingMode, quantity: '1', cost: '', batchNo: '', expiry: '' }
}

/** A typed amount: null when empty, NaN when it is not a number. */
function amount(text: string): number | null {
  const clean = text.replace(/,/g, '').trim()
  return clean === '' ? null : Number(clean)
}

/**
 * Record stock from the phone, like the web page: the type (Stock in first), the first six products as pictures, or
 * the ones matching the search, a barcode scan, and the list with quantities. Saved at once on the server, which
 * checks the stock and the permissions; the same id on a retry saves it only once.
 */
export function RecordStockScreen({ route }: RootScreenProps<'RecordStock'>) {
  const navigation = useNavigation()
  const queryClient = useQueryClient()
  const online = useOnline()
  const { can } = useAuth()
  const { width } = useWindowDimensions()
  const allowed = allowedStockChanges(can)
  const [type, setType] = useState<StockChangeType>(allowed[0] ?? 'stock_in')
  const batchesOn = can({ feature: 'BATCH_TRACKING' })
  const expiryOn = can({ feature: 'EXPIRY' })
  const incoming = isIncoming(type)
  const showCost = incoming && can({ permission: 'products.cost.view' })

  const warehouses = useQuery({ queryKey: ['mobile-warehouses'], queryFn: () => api.getJson<WarehouseView[]>('/api/v1/inventory/warehouses'), staleTime: 5 * 60_000 })
  const [chosenWarehouse, setChosenWarehouse] = useState('')
  const warehouseId = chosenWarehouse || warehouses.data?.find((w) => w.isDefault)?.id || warehouses.data?.[0]?.id || ''

  // Opened from a product: it is on the list until the list is changed.
  const productId = route.params?.productId
  const preset = useQuery({ queryKey: ['mobile-product', productId], queryFn: () => api.getJson<ProductDetail>(`/api/v1/products/${productId}`), enabled: !!productId })
  const presetLines = useMemo(
    () => (preset.data ? [lineOf({ ...preset.data, productId: preset.data.id, unitCode: preset.data.baseUnitCode })] : []),
    [preset.data],
  )
  const [editedLines, setEditedLines] = useState<Line[] | null>(null)
  const lines = editedLines ?? presetLines
  const setLines = (next: (current: Line[]) => Line[]) => setEditedLines(next(lines))
  const change = (id: string, changes: Partial<Line>) => setLines((current) => current.map((line) => (line.productId === id ? { ...line, ...changes } : line)))
  const onList = new Set(lines.map((line) => line.productId))

  const [text, setText] = useState('')
  const q = useDebounced(text.trim())
  const [reason, setReason] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  // One id per document: pressing Save again after a lost answer returns the one already saved.
  const [requestId, setRequestId] = useState(newTransactionId)

  // The first six products in priority order, or (with a search) the first twelve that match.
  const grid = useQuery({
    queryKey: ['mobile-stock-grid', warehouseId, q],
    queryFn: () => {
      const params = new URLSearchParams({ warehouseId, sort: 'priority', activeOnly: 'true', page: '1', pageSize: q ? '12' : '6' })
      if (q) params.set('q', q)
      return api.getJson<PagedResult<StockRow>>(`/api/v1/inventory/stock?${params}`)
    },
    enabled: !!warehouseId,
    placeholderData: keepPreviousData,
  })

  function add(row: StockRow) {
    setSaved(null)
    setMessage(null)
    if (onList.has(row.productId)) return
    setLines((current) => [...current, lineOf(row)])
  }

  function scan() {
    setScanHandler(async (code) => {
      setMessage(null)
      try {
        const params = new URLSearchParams({ warehouseId, activeOnly: 'true', q: code, page: '1', pageSize: '2' })
        const found = await api.getJson<PagedResult<StockRow>>(`/api/v1/inventory/stock?${params}`)
        const only = found.items.length === 1 ? found.items[0] : undefined
        if (only) add(only)
        else {
          setText(code)
          setMessage(found.items.length === 0 ? `No product has the barcode ${code}.` : 'More than one product matches. Tap Add on the right one.')
        }
      } catch (error) {
        setMessage(messageOf(error))
      }
    })
    navigation.navigate('Scan')
  }

  const post = useMutation({
    mutationFn: (body: CreateAdjustmentRequest) => api.send<AdjustmentView>('POST', '/api/v1/inventory/adjustments', body),
    onSuccess: (document) => {
      setSaved(`Saved as ${document.adjustmentNo}: ${lines.length} ${lines.length === 1 ? 'product' : 'products'}.`)
      setEditedLines([])
      setReason('')
      setRequestId(newTransactionId())
      void queryClient.invalidateQueries({ queryKey: ['mobile-products'] })
      void queryClient.invalidateQueries({ queryKey: ['mobile-product-stock'] })
      void queryClient.invalidateQueries({ queryKey: ['mobile-stock-grid'] })
    },
  })

  function submit() {
    setSaved(null)
    post.mutate({
      type,
      warehouseId,
      reason: reason.trim() || null,
      requestId,
      lines: lines.map((line) => {
        const batched = batchesOn && line.trackingMode === 'batch'
        const quantity = amount(line.quantity)
        return {
          productId: line.productId,
          // Not a number is sent as 0, so the server says what is wrong under the box.
          quantity: quantity === null || Number.isNaN(quantity) ? 0 : quantity,
          unitCost: showCost ? amount(line.cost) : null,
          batchNo: batched && line.batchNo.trim() ? line.batchNo.trim() : null,
          expiryDate: batched && incoming && expiryOn && line.expiry.trim() ? line.expiry.trim() : null,
        }
      }),
    })
  }

  if (allowed.length === 0) return <Screen><ErrorBox message="You do not have permission to record stock." /></Screen>
  if (warehouses.isPending) return <Loading />

  const errors = fieldErrorsOf(post.error)
  const lineError = (index: number, field: string) => errors[`lines[${index}].${field}`]
  const tileWidth = (width - space.lg * 2 - gap) / 2
  const rows = grid.data?.items ?? []
  const missingReason = needsReason(type) && !reason.trim()

  return (
    <Screen refreshing={grid.isRefetching} onRefresh={() => void grid.refetch()}>
      {!online && <Notice tone="warning" message="No internet. Recording stock needs the internet, so the server can check it." />}
      <ErrorBox message={loadErrorOf(warehouses.error)} />

      <Card>
        <Chips options={allowed.map((t) => ({ value: t, label: stockChangeLabels[t] }))} value={type} onChange={setType} />
        <Muted>{stockChangeHints[type]}</Muted>
        {(warehouses.data?.length ?? 0) > 1 &&
          ((warehouses.data?.length ?? 0) <= 3 ? (
            <Segmented options={warehouses.data!.map((w) => ({ value: w.id, label: w.name }))} value={warehouseId} onChange={setChosenWarehouse} />
          ) : (
            <Chips label="Warehouse" options={warehouses.data!.map((w) => ({ value: w.id, label: w.name }))} value={warehouseId} onChange={setChosenWarehouse} />
          ))}
      </Card>

      <View style={styles.searchRow}>
        <View style={styles.flex}>
          <TextInput
            accessibilityLabel="Search a product"
            value={text}
            onChangeText={setText}
            placeholder="Search by name, SKU, brand, model…"
            placeholderTextColor={colors.muted}
            autoCorrect={false}
            returnKeyType="search"
            style={styles.search}
          />
        </View>
        <Button label="Scan" variant="outline" style={styles.scan} onPress={scan} />
      </View>
      {message && <Notice tone="warning" message={message} />}
      <ErrorBox message={loadErrorOf(grid.error)} />

      <View style={styles.grid}>
        {rows.map((row) => {
          const added = onList.has(row.productId)
          return (
            <View key={row.productId} style={[styles.tile, { width: tileWidth }, added && styles.tileAdded]}>
              <ProductPicture productId={row.productId} imageId={row.imageId} name={row.name} style={styles.picture} />
              <View style={styles.tileBody}>
                <Text style={styles.tileName} numberOfLines={2}>
                  {row.name}
                </Text>
                {brandModel(row) && (
                  <Text style={styles.small} numberOfLines={1}>
                    {brandModel(row)}
                  </Text>
                )}
                <Text style={styles.small}>
                  {row.available} {row.unitCode} in stock
                </Text>
              </View>
              {added ? (
                <Text style={styles.onList}>On the list</Text>
              ) : (
                <Pressable accessibilityRole="button" accessibilityLabel={`Add ${row.name} to the list`} onPress={() => add(row)} style={({ pressed }) => [styles.add, pressed && styles.pressed]}>
                  <Text style={styles.addText}>+ Add</Text>
                </Pressable>
              )}
            </View>
          )
        })}
      </View>
      {!grid.isPending && rows.length === 0 && <Empty icon="stock" message={q ? 'No product matches.' : 'No products yet.'} />}
      {q && (grid.data?.totalCount ?? 0) > rows.length && <Muted>More products match. Type more words to find the right one.</Muted>}

      <Card>
        <Title>{lines.length === 0 ? 'The list is empty' : `On the list (${lines.length})`}</Title>
        {lines.length === 0 && <Muted>Press + Add on a product, or scan its barcode.</Muted>}
        {lines.map((line, index) => {
          const batched = batchesOn && line.trackingMode === 'batch'
          return (
            <View key={line.productId} style={styles.line}>
              <View style={styles.lineHead}>
                <ProductPicture productId={line.productId} imageId={line.imageId} name={line.name} size="small" style={styles.lineImage} />
                <View style={styles.flex}>
                  <Text style={styles.lineName} numberOfLines={2}>
                    {line.name}
                  </Text>
                  {brandModel(line) && <Text style={styles.small}>{brandModel(line)}</Text>}
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${line.name}`} hitSlop={8} onPress={() => setLines((current) => current.filter((l) => l.productId !== line.productId))}>
                  <Text style={styles.remove}>Remove</Text>
                </Pressable>
              </View>
              <View style={styles.qtyRow}>
                <QtyButton label="−" name={line.name} onPress={() => change(line.productId, { quantity: String(Math.max(type === 'correction' ? -Infinity : 0, (amount(line.quantity) || 0) - 1)) })} />
                <View style={styles.flex}>
                  <Field
                    label={`Quantity (${line.unitCode})`}
                    value={line.quantity}
                    onChangeText={(quantity) => change(line.productId, { quantity })}
                    keyboardType={type === 'correction' ? 'numbers-and-punctuation' : 'decimal-pad'}
                    error={lineError(index, 'quantity')}
                  />
                </View>
                <QtyButton label="+" name={line.name} onPress={() => change(line.productId, { quantity: String((amount(line.quantity) || 0) + 1) })} />
              </View>
              {showCost && <Field label="Cost per unit (₹, optional)" value={line.cost} onChangeText={(cost) => change(line.productId, { cost })} keyboardType="decimal-pad" error={lineError(index, 'unitCost')} />}
              {batched && (
                <Field
                  label="Batch number"
                  value={line.batchNo}
                  onChangeText={(batchNo) => change(line.productId, { batchNo })}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  error={lineError(index, 'batchNo') ?? lineError(index, 'batchId')}
                  hint={incoming ? 'A new or an existing batch.' : 'The batch the stock comes from.'}
                />
              )}
              {batched && incoming && expiryOn && (
                <Field label="Expiry date (optional)" value={line.expiry} onChangeText={(expiry) => change(line.productId, { expiry })} placeholder="YYYY-MM-DD" keyboardType="numbers-and-punctuation" error={lineError(index, 'expiryDate')} />
              )}
              {lineError(index, 'productId') ? <ErrorBox message={lineError(index, 'productId')} /> : null}
            </View>
          )
        })}
      </Card>

      <Field label={needsReason(type) ? 'Reason' : 'Note (optional)'} value={reason} onChangeText={setReason} maxLength={300} placeholder={type === 'damage' ? 'e.g. Dropped while unloading' : undefined} error={errors.reason} />
      {saved && <Notice tone="success" message={saved} />}
      <ErrorBox message={post.error ? (Object.keys(errors).length > 0 ? 'Check the boxes marked in red.' : messageOf(post.error)) : null} />
      <Button
        label={`Save ${stockChangeLabels[type].toLowerCase()}`}
        busy={post.isPending}
        disabled={!online || lines.length === 0 || !warehouseId || missingReason}
        onPress={submit}
      />
      {missingReason && lines.length > 0 && <Muted>Write the reason to save.</Muted>}
    </Screen>
  )
}

function QtyButton({ label, name, onPress }: { label: string; name: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label === '+' ? 'One more' : 'One less'} ${name}`} onPress={onPress} style={({ pressed }) => [styles.qtyButton, pressed && styles.pressed]}>
      <Text style={styles.qtyText}>{label}</Text>
    </Pressable>
  )
}

const styles = sheet(() => ({
  flex: { flex: 1 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  search: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingHorizontal: space.md, fontSize: font.body, color: colors.text, backgroundColor: colors.card },
  scan: { minWidth: 80 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap },
  tile: { backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  tileAdded: { borderColor: colors.primary, borderWidth: 2 },
  picture: { width: '100%', aspectRatio: 1.25 },
  tileBody: { padding: space.sm, gap: 2, flexGrow: 1 },
  tileName: { minHeight: 38, fontSize: 14, lineHeight: 19, fontWeight: '600', color: colors.text },
  small: { fontSize: 12, color: colors.muted },
  add: { margin: space.sm, marginTop: 0, minHeight: 40, borderRadius: radius.sm, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  addText: { color: colors.white, fontWeight: '700', fontSize: font.body },
  onList: { margin: space.sm, marginTop: 0, minHeight: 40, textAlign: 'center', textAlignVertical: 'center', lineHeight: 40, color: colors.primary, fontWeight: '700', fontSize: font.body },
  pressed: { opacity: 0.75 },
  line: { gap: space.sm, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  lineHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  lineImage: { width: 44, height: 44, borderRadius: radius.sm },
  lineName: { fontSize: font.body, fontWeight: '600', color: colors.text },
  remove: { color: colors.danger, fontWeight: '600', fontSize: font.small },
  qtyRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  qtyButton: { width: 48, height: 48, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  qtyText: { fontSize: 22, fontWeight: '700', color: colors.primary },
}))
