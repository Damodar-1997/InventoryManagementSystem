import { formatMoney, type DashboardView, type ReportWho } from '@ims/shared'
import { useNavigation } from '@react-navigation/native'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useAuth, useMe } from '../authContext'
import { loadErrorOf } from '../errors'
import { api } from '../session'
import { colors, font, space } from '../theme'
import { Badge, Button, Card, ErrorBox, ListItem, Loading, Muted, Screen, Segmented, Title } from '../ui'
import { useT } from '../i18n'

/**
 * The dashboard: the same figures as the web dashboard, cut down to what fits a phone. Sales figures are everybody's or
 * only the user's own bills; the server allows everybody's only with reports.all_users.
 */
export function HomeScreen() {
  const t = useT()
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

  const bills = (n: number) => t(n === 1 ? '{n} bill' : '{n} bills', { n })

  return (
    <Screen refreshing={dashboard.isRefetching} onRefresh={() => void dashboard.refetch()}>
      <View>
        <Title>{t('Hello, {name}', { name: me.user.fullName.split(' ')[0] ?? '' })}</Title>
        <Muted>{me.tenant?.displayName}</Muted>
      </View>
      <ErrorBox message={loadErrorOf(dashboard.error)} />

      {can({ feature: 'SALES', permission: 'sales.invoice.create' }) && <Button label={t('New bill')} onPress={() => navigation.navigate('Tabs', { screen: 'Bill' })} />}

      {data && (
        <>
          {data.todaySales &&
            (data.canSeeEveryone ? (
              <Segmented
                options={[
                  { value: 'all', label: t('Everyone') },
                  { value: 'mine', label: t('Only mine') },
                ]}
                value={who}
                onChange={setWho}
              />
            ) : (
              <Muted>{t('Sales: your own bills only')}</Muted>
            ))}

          <View style={styles.grid}>
            {data.todaySales && <Figure label={t("Today's sales")} value={formatMoney(data.todaySales.amount)} detail={bills(data.todaySales.bills)} />}
            {data.weekSales && <Figure label={t('This week')} value={formatMoney(data.weekSales.amount)} detail={bills(data.weekSales.bills)} />}
            {data.monthSales && <Figure label={t('This month')} value={formatMoney(data.monthSales.amount)} detail={bills(data.monthSales.bills)} />}
            {data.customerDues !== null && (
              <Figure label={t('Customers owe')} value={formatMoney(data.customerDues)} detail={t('{n} customers', { n: data.customersWithDues ?? 0 })} tone={data.customerDues > 0 ? 'warning' : undefined} />
            )}
            {data.lowStock !== null && <Figure label={t('Low stock')} value={String(data.lowStock)} detail={t('products')} tone={data.lowStock > 0 ? 'warning' : undefined} />}
            {data.outOfStock !== null && <Figure label={t('Out of stock')} value={String(data.outOfStock)} detail={t('products')} tone={data.outOfStock > 0 ? 'danger' : undefined} />}
            {data.stockValue !== null && <Figure label={t('Stock value')} value={formatMoney(data.stockValue)} detail={t('at average cost')} />}
            {data.monthGrossProfit !== null && (
              <Figure label={t('Profit this month')} value={formatMoney(data.monthGrossProfit)} detail={data.monthMargin !== null ? t('{n}% margin', { n: data.monthMargin.toFixed(1) }) : ''} />
            )}
          </View>

          {data.stockAlerts && data.stockAlerts.length > 0 && (
            <Card>
              <Title>{t('Stock alerts')}</Title>
              {data.stockAlerts.slice(0, 8).map((alert) => (
                <ListItem
                  key={alert.productId}
                  title={alert.name}
                  subtitle={`${alert.available} ${alert.unitCode} left${alert.minStock !== null ? ` · minimum ${alert.minStock}` : ''}`}
                  right={<Badge label={alert.level === 'out' ? t('Out') : t('Low')} tone={alert.level === 'out' ? 'danger' : 'warning'} />}
                  onPress={() => navigation.navigate('Product', { productId: alert.productId, name: alert.name })}
                />
              ))}
            </Card>
          )}

          {data.topProducts && data.topProducts.length > 0 && (
            <Card>
              <Title>{t('Best sellers this month')}</Title>
              {data.topProducts.slice(0, 5).map((p) => (
                <ListItem
                  key={p.productId}
                  title={p.name}
                  subtitle={t('{qty} {unit} sold', { qty: p.quantity, unit: p.unitCode })}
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
