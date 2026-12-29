import { type CategoryView, formatMoney, type PagedResult, type ProductDetail, type ProductListItem, type ProductStockView, type StockRow } from '@ims/shared'
import { useNavigation } from '@react-navigation/native'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { FlatList, StyleSheet, View } from 'react-native'
import { useAuth } from '../authContext'
import { loadErrorOf } from '../errors'
import { useT } from '../i18n'
import { localPlace } from '../localApi'
import { useDebounced } from '../hooks'
import { ProductPicture } from '../ProductPicture'
import type { RootScreenProps } from '../navigation'
import { api } from '../session'
import { colors, sheet, space } from '../theme'
import { Badge, Button, Card, Empty, ErrorBox, Field, ListItem, Loading, Muted, Row, Screen, Segmented, Title, ListScreen } from '../ui'
import { setScanHandler } from '../scan'
import { allowedStockChanges } from '../stock'

type Level = '' | 'attention' | 'out'

/** "Samsung · Galaxy S24", or null when the product has neither. */
const brandModel = (p: { brand?: string | null; model?: string | null }) => [p.brand, p.model].filter(Boolean).join(' · ') || null

const levelBadge = { ok: { label: 'In stock', tone: 'success' }, low: { label: 'Low', tone: 'warning' }, out: { label: 'Out', tone: 'danger' } } as const

/**
 * Products with their stock. With inventory.view the list is the stock list (quantity and level); without it, the
 * product list (price only).
 */
export function ProductsScreen() {
  const { can } = useAuth()
  const navigation = useNavigation()
  const [text, setText] = useState('')
  const [level, setLevel] = useState<Level>('')
  const q = useDebounced(text.trim())
  const withStock = can({ feature: 'INVENTORY', permission: 'inventory.view' })
  const addsProducts = can({ feature: 'PRODUCTS', permission: 'products.manage' })
  const recordsStock = allowedStockChanges(can).length > 0

  const list = useInfiniteQuery({
    queryKey: ['mobile-products', withStock, q, level],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ page: String(pageParam), pageSize: '25' })
      if (q) params.set('q', q)
      if (withStock && level) params.set('level', level)
      return api.getJson<PagedResult<StockRow | ProductListItem>>(withStock ? `/api/v1/inventory/stock?${params}` : `/api/v1/products?${params}&status=active`)
    },
    getNextPageParam: (last) => (last.page * last.pageSize < last.totalCount ? last.page + 1 : undefined),
  })

  const rows = list.data?.pages.flatMap((p) => p.items) ?? []
  const total = list.data?.pages[0]?.totalCount ?? 0

  return (
    <ListScreen>
      <View style={styles.filters}>
        {(addsProducts || recordsStock) && (
          <View style={styles.actions}>
            {addsProducts && <Button label="+ Add product" variant="outline" style={styles.flex} onPress={() => navigation.navigate('AddProduct')} />}
            {recordsStock && <Button label="Record stock" style={styles.flex} onPress={() => navigation.navigate('RecordStock')} />}
          </View>
        )}
        <View style={styles.searchRow}>
          <View style={styles.flex}>
            <Field label="Search" value={text} onChangeText={setText} placeholder="Name, SKU, brand, model…" autoCorrect={false} returnKeyType="search" />
          </View>
          <Button
            label="Scan"
            variant="outline"
            style={styles.scan}
            onPress={() => {
              setScanHandler((code) => setText(code))
              navigation.navigate('Scan')
            }}
          />
        </View>
        {withStock && (
          <Segmented
            options={[
              { value: '', label: 'All' },
              { value: 'attention', label: 'Low or out' },
              { value: 'out', label: 'Out of stock' },
            ]}
            value={level}
            onChange={setLevel}
          />
        )}
        <Muted>{list.isPending ? 'Loading…' : `${total} products`}</Muted>
      </View>
      <ErrorBox message={loadErrorOf(list.error)} />
      <FlatList
        data={rows}
        keyExtractor={(row) => ('productId' in row ? row.productId : row.id)}
        contentContainerStyle={styles.list}
        refreshing={list.isRefetching && !list.isFetchingNextPage}
        onRefresh={() => void list.refetch()}
        onEndReached={() => list.hasNextPage && !list.isFetchingNextPage && void list.fetchNextPage()}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={list.isPending ? <Loading /> : <Empty icon="stock" message="No products found." />}
        renderItem={({ item }) => {
          if ('productId' in item) {
            const badge = levelBadge[item.level]
            return (
              <ListItem
                left={<ProductPicture productId={item.productId} imageId={item.imageId} name={item.name} size="small" style={styles.thumb} />}
                title={item.name}
                subtitle={[brandModel(item), `${item.sku} · ${item.available} ${item.unitCode} available`].filter(Boolean).join('\n')}
                subtitleLines={2}
                right={<Badge label={badge.label} tone={badge.tone} />}
                onPress={() => navigation.navigate('Product', { productId: item.productId, name: item.name })}
              />
            )
          }
          return (
            <ListItem
              left={<ProductPicture productId={item.id} imageId={item.imageId ?? null} name={item.name} size="small" style={styles.thumb} />}
              title={item.name}
              subtitle={[brandModel(item), `${item.sku}${item.categoryName ? ` · ${item.categoryName}` : ''}`].filter(Boolean).join('\n')}
              subtitleLines={2}
              right={formatMoney(item.sellingPrice)}
              onPress={() => navigation.navigate('Product', { productId: item.id, name: item.name })}
            />
          )
        }}
      />
    </ListScreen>
  )
}

/** One product: picture, brand and model, price, GST, barcodes, and stock in each warehouse. */
export function ProductScreen({ route }: RootScreenProps<'Product'>) {
  const t = useT()
  const { productId } = route.params
  const { can } = useAuth()
  const product = useQuery({ queryKey: ['mobile-product', productId], queryFn: () => api.getJson<ProductDetail>(`/api/v1/products/${productId}`) })
  const withStock = can({ feature: 'INVENTORY', permission: 'inventory.view' })
  const recordsStock = allowedStockChanges(can).length > 0
  const navigation = useNavigation()
  const stock = useQuery({
    queryKey: ['mobile-product-stock', productId],
    queryFn: () => api.getJson<ProductStockView>(`/api/v1/inventory/products/${productId}/stock`),
    enabled: withStock,
  })

  const categories = useQuery({ queryKey: ['mobile-categories'], queryFn: () => api.getJson<CategoryView[]>('/api/v1/categories'), staleTime: 5 * 60_000 })

  if (product.isPending) return <Loading />
  const p = product.data
  const category = p?.categoryId ? categories.data?.find((c) => c.id === p.categoryId) : undefined
  const parent = category?.parentId ? categories.data?.find((c) => c.id === category.parentId) : undefined

  return (
    <Screen refreshing={product.isRefetching} onRefresh={() => void Promise.all([product.refetch(), withStock ? stock.refetch() : null])}>
      <ErrorBox message={loadErrorOf(product.error)} />
      {p && (
        <Card>
          <ProductPicture productId={p.id} imageId={p.imageId} name={p.name} style={styles.picture} />
          <Title>{p.name}</Title>
          <Muted>{p.sku}</Muted>
          {p.brand ? <Row label="Brand" value={p.brand} /> : null}
          {p.model ? <Row label="Model" value={p.model} /> : null}
          {category ? <Row label="Category" value={parent ? `${parent.name} › ${category.name}` : category.name} /> : null}
          {p.priorityOrder !== null ? <Row label="Priority order" value={String(p.priorityOrder)} /> : null}
          <Row label="Selling price" value={formatMoney(p.sellingPrice)} strong />
          {p.mrp !== null && <Row label="MRP" value={formatMoney(p.mrp)} />}
          <Row label="GST" value={`${p.gstRate}%${p.priceIncludesTax ? ' (included in price)' : ''}`} />
          {p.hsnCode ? <Row label="HSN code" value={p.hsnCode} /> : null}
          {p.barcodes.length > 0 && <Row label="Barcode" value={p.barcodes.map((b) => b.code).join(', ')} />}
          {p.description ? <Muted>{p.description}</Muted> : null}
          {p.units.length > 1 && <Row label="Units" value={p.units.map((u) => `${u.unitCode}${u.conversionFactor !== 1 ? ` (${u.conversionFactor} ${p.baseUnitCode})` : ''}`).join(', ')} />}
          {p.status !== 'active' && <Badge label="Not sold now" tone="neutral" />}
          {/* Online and on the shop owner's phone; a shop's staff phone changes nothing (design 11 §6). */}
          {(localPlace() === null || localPlace() === 'main') && can({ feature: 'PRODUCTS', permission: 'products.manage' }) && (
            <Button label={t('Change product details')} variant="outline" onPress={() => navigation.navigate('EditProduct', { productId: p.id, name: p.name })} />
          )}
        </Card>
      )}
      {withStock && (
        <Card>
          <Title>Stock</Title>
          <ErrorBox message={loadErrorOf(stock.error)} />
          {stock.data && (
            <>
              <View style={styles.stockHead}>
                <Row label="Available" value={`${stock.data.available} ${stock.data.unitCode}`} strong />
                <Badge label={levelBadge[stock.data.level].label} tone={levelBadge[stock.data.level].tone} />
              </View>
              {stock.data.minStockLevel !== null && <Row label="Minimum stock" value={`${stock.data.minStockLevel} ${stock.data.unitCode}`} />}
              {stock.data.stockValue !== null && <Row label="Stock value" value={formatMoney(stock.data.stockValue)} />}
              {stock.data.positions.map((pos) => (
                <ListItem
                  key={`${pos.warehouseId}:${pos.batchId ?? ''}`}
                  title={pos.warehouseName}
                  subtitle={pos.batchNo ? `Batch ${pos.batchNo}${pos.expiryDate ? ` · expires ${pos.expiryDate}` : ''}` : null}
                  right={`${pos.available} ${stock.data.unitCode}`}
                />
              ))}
            </>
          )}
          {recordsStock && p && p.status === 'active' && <Button label="Record stock" onPress={() => navigation.navigate('RecordStock', { productId: p.id })} />}
        </Card>
      )}
    </Screen>
  )
}

const styles = sheet(() => ({
  flex: { flex: 1 },
  filters: { padding: space.lg, paddingBottom: space.sm, gap: space.sm },
  actions: { flexDirection: 'row', gap: space.sm },
  searchRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  scan: { minWidth: 80 },
  list: { paddingHorizontal: space.lg, paddingBottom: space.xl * 2 },
  thumb: { width: 52, height: 52, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  picture: { width: '100%', height: 200, borderRadius: 12, marginBottom: space.sm },
  stockHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
}))
