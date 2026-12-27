import { formatMoney, type DashboardView, type ReportWho } from '@ims/shared'
import { useNavigation } from '@react-navigation/native'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useAuth, useMe } from '../authContext'
import { messageOf } from '../errors'
import { api } from '../session'
import { colors, font, space } from '../theme'
import { Badge, Button, Card, ErrorBox, ListItem, Loading, Muted, Screen, Segmented, Title } from '../ui'

/**
 * The dashboard: the same figures as the web dashboard, cut down to what fits a phone. Sales figures are everybody's or
 * only the user's own bills; the server allows everybody's only with reports.all_users.
 */
export function HomeScreen() {
  const me = useMe()
  const { can } = useAuth()
  const navigation = useNavigation()
  const [who, setWho] = useState<ReportWho>('all')
  const dashboard = useQuery({
    queryKey: ['dashboard', who],
    queryFn: () => api.getJson<DashboardView>(`/api/v1/dashboard?who=${who}`),
    placeholderData: keepPreviousData,
  })
  const data = dashboard.data

  if (dashboard.isPending) return <Loading />

  const bills = (n: number) => `${n} ${n === 1 ? 'bill' : 'bills'}`

  return (
    <Screen refreshing={dashboard.isRefetching} onRefresh={() => void dashboard.refetch()}>
      <View>
        <Title>Hello, {me.user.fullName.split(' ')[0]}</Title>
        <Muted>{me.tenant?.displayName}</Muted>
      </View>
      <ErrorBox message={dashboard.error ? messageOf(dashboard.error) : null} />

      {can({ feature: 'SALES', permission: 'sales.invoice.create' }) && <Button label="New bill" onPress={() => navigation.navigate('Tabs', { screen: 'Bill' })} />}

      {data && (
        <>
          {data.todaySales &&
            (data.canSeeEveryone ? (
              <Segmented
                options={[
                  { value: 'all', label: 'Everyone' },
                  { value: 'mine', label: 'Only mine' },
                ]}
                value={who}
                onChange={setWho}
              />
            ) : (
              <Muted>Sales: your own bills only</Muted>
            ))}

          <View style={styles.grid}>
            {data.todaySales && <Figure label="Today's sales" value={formatMoney(data.todaySales.amount)} detail={bills(data.todaySales.bills)} />}
            {data.weekSales && <Figure label="This week" value={formatMoney(data.weekSales.amount)} detail={bills(data.weekSales.bills)} />}
            {data.monthSales && <Figure label="This month" value={formatMoney(data.monthSales.amount)} detail={bills(data.monthSales.bills)} />}
            {data.customerDues !== null && (
              <Figure label="Customers owe" value={formatMoney(data.customerDues)} detail={`${data.customersWithDues ?? 0} customers`} tone={data.customerDues > 0 ? 'warning' : undefined} />
            )}
            {data.lowStock !== null && <Figure label="Low stock" value={String(data.lowStock)} detail="products" tone={data.lowStock > 0 ? 'warning' : undefined} />}
            {data.outOfStock !== null && <Figure label="Out of stock" value={String(data.outOfStock)} detail="products" tone={data.outOfStock > 0 ? 'danger' : undefined} />}
            {data.stockValue !== null && <Figure label="Stock value" value={formatMoney(data.stockValue)} detail="at average cost" />}
            {data.monthGrossProfit !== null && (
              <Figure label="Profit this month" value={formatMoney(data.monthGrossProfit)} detail={data.monthMargin !== null ? `${data.monthMargin.toFixed(1)}% margin` : ''} />
            )}
          </View>

          {data.stockAlerts && data.stockAlerts.length > 0 && (
            <Card>
              <Title>Stock alerts</Title>
              {data.stockAlerts.slice(0, 8).map((alert) => (
                <ListItem
                  key={alert.productId}
                  title={alert.name}
                  subtitle={`${alert.available} ${alert.unitCode} left${alert.minStock !== null ? ` · minimum ${alert.minStock}` : ''}`}
                  right={<Badge label={alert.level === 'out' ? 'Out' : 'Low'} tone={alert.level === 'out' ? 'danger' : 'warning'} />}
                  onPress={() => navigation.navigate('Product', { productId: alert.productId, name: alert.name })}
                />
              ))}
            </Card>
          )}

          {data.topProducts && data.topProducts.length > 0 && (
            <Card>
              <Title>Best sellers this month</Title>
              {data.topProducts.slice(0, 5).map((p) => (
                <ListItem
                  key={p.productId}
                  title={p.name}
                  subtitle={`${p.quantity} ${p.unitCode} sold`}
                  right={formatMoney(p.amount)}
                  onPress={() => navigation.navigate('Product', { productId: p.productId, name: p.name })}
                />
              ))}
            </Card>
          )}
        </>
      )}
    </Screen>
  )
}

function Figure({ label, value, detail, tone }: { label: string; value: string; detail: string; tone?: 'warning' | 'danger' }) {
  return (
    <View style={styles.figure}>
      <Text style={styles.figureLabel}>{label}</Text>
      <Text style={[styles.figureValue, tone === 'warning' && { color: colors.warning }, tone === 'danger' && { color: colors.danger }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={styles.figureDetail}>{detail}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  figure: { flexBasis: '47%', flexGrow: 1, backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: space.md, gap: 2 },
  figureLabel: { fontSize: font.small, color: colors.muted },
  figureValue: { fontSize: font.title, fontWeight: '700', color: colors.text },
  figureDetail: { fontSize: 12, color: colors.muted },
})
