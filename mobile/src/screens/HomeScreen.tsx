import { formatMoney, type DashboardView, type ReportWho, type SalesPeriod } from '@ims/shared'
import { useNavigation } from '@react-navigation/native'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useAuth, useMe } from '../authContext'
import { loadErrorOf } from '../errors'
import { haptic } from '../haptics'
import { Icon, type IconName } from '../icons'
import { api } from '../session'
import { allowedStockChanges } from '../stock'
import { colors, font, live, look, radius, sheet, space, surface } from '../theme'
import { Card, ErrorBox, Loading, Muted, Screen, Segmented, Title } from '../ui'
import { useT } from '../i18n'

/** One row of "Needs attention": a coloured mark, what it is, and where a tap goes. */
export interface AttentionItem {
  key: string
  tone: 'danger' | 'warning' | 'info'
  icon: IconName
  title: string
  detail?: string
  onPress: () => void
}

/**
 * Home: what matters today first. A navy card with today's sales (and the change from yesterday), quick buttons, a
 * "Needs attention" list that goes straight to the problem, the last 7 days as bars, then the other figures and the best
 * sellers. The same figures as before, from the same /api/v1/dashboard answer (server or phone-only shop); sales are
 * everybody's or only the user's own bills (reports.all_users). `attention` adds rows (staff products to approve).
 */
export function HomeScreen({ attention = [] }: { attention?: AttentionItem[] }) {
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

  if (dashboard.isPending) return <Loading kind="home" />

  const bills = (n: number) => t(n === 1 ? '{n} bill' : '{n} bills', { n })
  const daily = data?.salesTrends?.daily ?? []
  const yesterday = daily.length >= 2 ? daily[daily.length - 2] : undefined

  // Quick buttons: only what this user may do, at most four.
  const actions = [
    can({ feature: 'SALES', permission: 'sales.invoice.create' }) && { key: 'bill', icon: 'bill' as const, label: t('New bill'), onPress: () => navigation.navigate('Tabs', { screen: 'Bill' }) },
    can({ feature: 'SALES', permission: 'sales.view' }) && { key: 'bills', icon: 'bills' as const, label: t('Recent bills'), onPress: () => navigation.navigate('Invoices') },
    allowedStockChanges(can).length > 0 && { key: 'stock', icon: 'recordStock' as const, label: t('Record stock'), onPress: () => navigation.navigate('RecordStock') },
    can({ feature: 'PRODUCTS', permission: 'products.manage' }) && { key: 'product', icon: 'product' as const, label: t('Add product'), onPress: () => navigation.navigate('AddProduct') },
    can({ feature: 'CUSTOMERS', permission: 'customers.view' }) && { key: 'customers', icon: 'customers' as const, label: t('Customers'), onPress: () => navigation.navigate('Tabs', { screen: 'Customers' }) },
  ]
    .filter((a) => !!a)
    .slice(0, 4)

  // Needs attention: out of stock, low stock, money owed, then what the caller adds.
  const goStock = () => navigation.navigate('Tabs', { screen: 'Products' })
  const names = (level: 'out' | 'low') =>
    (data?.stockAlerts ?? [])
      .filter((a) => a.level === level)
      .slice(0, 3)
      .map((a) => a.name)
      .join(', ')
  const rows: AttentionItem[] = [
    ...(data?.outOfStock ? [{ key: 'out', tone: 'danger' as const, icon: 'out' as const, title: t('{n} products out of stock', { n: data.outOfStock }), detail: names('out'), onPress: goStock }] : []),
    ...(data?.lowStock ? [{ key: 'low', tone: 'warning' as const, icon: 'low' as const, title: t('{n} products running low', { n: data.lowStock }), detail: names('low'), onPress: goStock }] : []),
    ...(data?.customerDues
      ? [{
          key: 'dues',
          tone: 'info' as const,
          icon: 'dues' as const,
          title: t('Customers owe {amount}', { amount: formatMoney(data.customerDues) }),
          detail: t('{n} customers', { n: data.customersWithDues ?? 0 }),
          onPress: () => navigation.navigate('Tabs', { screen: 'Customers' }),
        }]
      : []),
    ...attention,
  ]

  return (
    <Screen refreshing={dashboard.isRefetching} onRefresh={() => void dashboard.refetch()}>
      <View style={styles.hero}>
        <Text style={styles.hello}>{t('Hello, {name}', { name: me.user.fullName.split(' ')[0] ?? '' })}</Text>
        <Text style={styles.shop}>{me.tenant?.displayName}</Text>
        {data?.todaySales && (
          <>
            <Text style={styles.heroLabel}>{t("Today's sales")}</Text>
            <Text style={styles.heroAmount} numberOfLines={1} adjustsFontSizeToFit>
              {formatMoney(data.todaySales.amount)}
            </Text>
            <View style={styles.heroFoot}>
              <Text style={styles.heroBills}>{bills(data.todaySales.bills)}</Text>
              {yesterday && <Change today={data.todaySales.amount} yesterday={yesterday.amount} />}
            </View>
          </>
        )}
      </View>
      <ErrorBox message={loadErrorOf(dashboard.error)} />

      {actions.length > 0 && (
        <View style={styles.actions}>
          {actions.map((a) => (
            <Pressable
              key={a.key}
              accessibilityRole="button"
              accessibilityLabel={a.label}
              onPress={() => {
                haptic.tap()
                a.onPress()
              }}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}
            >
              <View style={[styles.actionMark, a.key === 'bill' && styles.actionMarkMain]}>
                <Icon name={a.icon} size={22} color={a.key === 'bill' ? colors.white : colors.primary} />
              </View>
              <Text style={styles.actionLabel} numberOfLines={2}>
                {a.label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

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

          {(rows.length > 0 || data.lowStock !== null) && (
            <Card>
              <Title>{t('Needs attention')}</Title>
              {rows.length === 0 ? (
                <View style={styles.row}>
                  <View style={[styles.rowMark, styles.markGood]}>
                    <Icon name="good" size={20} color={colors.success} />
                  </View>
                  <Text style={styles.rowTitle}>{t('All good. Nothing needs you now.')}</Text>
                </View>
              ) : (
                rows.map((row) => (
                  <Pressable
                    key={row.key}
                    accessibilityRole="button"
                    accessibilityLabel={[row.title, row.detail].filter(Boolean).join('. ')}
                    onPress={row.onPress}
                    style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                  >
                    <View style={[styles.rowMark, markStyles[row.tone]]}>
                      <Icon name={row.icon} size={18} color={markColors[row.tone]} />
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.rowTitle}>{row.title}</Text>
                      {row.detail ? (
                        <Text style={styles.rowDetail} numberOfLines={1}>
                          {row.detail}
                        </Text>
                      ) : null}
                    </View>
                    <Icon name="chevron" size={20} color={colors.muted} />
                  </Pressable>
                ))
              )}
            </Card>
          )}

          {daily.length > 0 && <WeekChart days={daily.slice(-7)} />}

          <View style={styles.grid}>
            {data.weekSales && <Figure label={t('This week')} value={formatMoney(data.weekSales.amount)} detail={bills(data.weekSales.bills)} wide={look.style === 'bento'} />}
            {data.monthSales && <Figure label={t('This month')} value={formatMoney(data.monthSales.amount)} detail={bills(data.monthSales.bills)} />}
            {data.monthGrossProfit !== null && (
              <Figure label={t('Profit this month')} value={formatMoney(data.monthGrossProfit)} detail={data.monthMargin !== null ? t('{n}% margin', { n: data.monthMargin.toFixed(1) }) : ''} />
            )}
            {data.stockValue !== null && <Figure label={t('Stock value')} value={formatMoney(data.stockValue)} detail={t('at average cost')} />}
          </View>

          {data.topProducts && data.topProducts.length > 0 && (
            <Card>
              <Title>{t('Best sellers this month')}</Title>
              {data.topProducts.slice(0, 3).map((p, index) => (
                <Pressable
                  key={p.productId}
                  accessibilityRole="button"
                  onPress={() => navigation.navigate('Product', { productId: p.productId, name: p.name })}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <View style={[styles.rowMark, styles.rank]}>
                    <Text style={[styles.rowMarkText, styles.rankText]}>{index + 1}</Text>
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {p.name}
                    </Text>
                    <Text style={styles.rowDetail}>{t('{qty} {unit} sold', { qty: p.quantity, unit: p.unitCode })}</Text>
                  </View>
                  <Text style={styles.rowAmount}>{formatMoney(p.amount)}</Text>
                </Pressable>
              ))}
            </Card>
          )}
        </>
      )}
    </Screen>
  )
}

/** "12% more than yesterday" with an arrow, in green or red. */
function Change({ today, yesterday }: { today: number; yesterday: number }) {
  const t = useT()
  let text: string
  let up = true
  if (yesterday <= 0) {
    if (today <= 0) return null
    text = t('Yesterday: {amount}', { amount: formatMoney(0) })
  } else {
    const percent = Math.round(((today - yesterday) / yesterday) * 100)
    up = percent >= 0
    text = percent === 0 ? t('Same as yesterday') : t(up ? '{n}% more than yesterday' : '{n}% less than yesterday', { n: Math.abs(percent) })
  }
  return (
    <View style={[styles.change, up ? styles.changeUp : styles.changeDown]}>
      <Icon name={up ? 'up' : 'down'} size={14} color={colors.white} strokeWidth={2.6} />
      <Text style={styles.changeText}>{text}</Text>
    </View>
  )
}

/** The last 7 days as bars (plain views, no chart library). Tap a bar to see that day; today is selected first. */
function WeekChart({ days }: { days: SalesPeriod[] }) {
  const t = useT()
  const [picked, setPicked] = useState(days.length - 1)
  const max = Math.max(...days.map((d) => d.amount), 0)
  const total = days.reduce((sum, d) => sum + d.amount, 0)
  const shown = days[Math.min(picked, days.length - 1)]
  const dayName = (period: SalesPeriod, index: number) => (index === days.length - 1 ? t('Today') : period.start.slice(8, 10).replace(/^0/, ''))

  return (
    <Card>
      <View style={styles.chartHead}>
        <Title>{t('Last 7 days')}</Title>
        <Text style={styles.chartTotal}>{formatMoney(total)}</Text>
      </View>
      {shown && (
        <Muted>
          {picked === days.length - 1 ? t('Today') : shown.start.split('-').reverse().join('-')}: {formatMoney(shown.amount)} · {t(shown.bills === 1 ? '{n} bill' : '{n} bills', { n: shown.bills })}
        </Muted>
      )}
      <View style={styles.bars} accessibilityRole="adjustable" accessibilityLabel={t('Sales of the last 7 days')}>
        {days.map((day, index) => {
          const on = index === picked
          const height = max > 0 ? Math.max(4, Math.round((day.amount / max) * 96)) : 4
          return (
            <Pressable
              key={day.start}
              accessibilityRole="button"
              accessibilityLabel={`${day.start}: ${formatMoney(day.amount)}`}
              onPress={() => {
                if (!on) haptic.select()
                setPicked(index)
              }}
              style={styles.barBox}
              hitSlop={4}
            >
              <View style={styles.barTrack}>
                <View style={[styles.bar, { height }, on ? styles.barOn : day.amount > 0 ? null : styles.barEmpty]} />
              </View>
              <Text style={[styles.barLabel, on && styles.barLabelOn]} numberOfLines={1}>
                {dayName(day, index)}
              </Text>
            </Pressable>
          )
        })}
      </View>
    </Card>
  )
}

function Figure({ label, value, detail, wide }: { label: string; value: string; detail: string; wide?: boolean }) {
  return (
    <View style={[styles.figure, wide && styles.figureWide]}>
      <Text style={styles.figureLabel}>{label}</Text>
      <Text style={[styles.figureValue, wide && styles.figureValueWide]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      {detail ? <Text style={styles.figureDetail}>{detail}</Text> : null}
    </View>
  )
}

const styles = sheet(() => ({
  flex: { flex: 1 },
  pressed: { opacity: 0.6 },
  hero: { gap: 2, padding: space.lg, borderRadius: radius.lg, backgroundColor: colors.navy },
  hello: { fontSize: font.title, fontWeight: '700', color: colors.white },
  shop: { fontSize: font.small, color: colors.white, opacity: 0.75 },
  heroLabel: { marginTop: space.md, fontSize: font.small, color: colors.white, opacity: 0.75 },
  heroAmount: { fontSize: 34, fontWeight: '800', color: colors.white },
  heroFoot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, marginTop: space.xs },
  heroBills: { fontSize: font.small, color: colors.white, opacity: 0.9 },
  change: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: 999 },
  changeUp: { backgroundColor: '#1f8a4c' },
  changeDown: { backgroundColor: '#b4382a' },
  changeText: { fontSize: 12, fontWeight: '700', color: colors.white },
  // Bento: the quick actions become two-by-two tiles, the icon beside the words.
  actions: look.style === 'bento' ? { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm } : { flexDirection: 'row', gap: space.sm },
  action:
    look.style === 'bento'
      ? { flexBasis: '47%', flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md, ...surface('card') }
      : { flex: 1, alignItems: 'center', gap: space.xs, paddingVertical: space.md, borderRadius: radius.md, ...surface('card') },
  actionMark: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  actionMarkMain: { backgroundColor: colors.primary },
  actionLabel: look.style === 'bento' ? { flex: 1, fontSize: font.small, fontWeight: '700', color: colors.text } : { fontSize: 12, fontWeight: '600', color: colors.text, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, paddingVertical: space.xs },
  rowMark: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  rowMarkText: { fontSize: 16, fontWeight: '800' },
  rowTitle: { fontSize: font.body, fontWeight: '600', color: colors.text },
  rowDetail: { fontSize: 12, color: colors.muted },
  rowAmount: { fontSize: font.body, fontWeight: '700', color: colors.text },
  markGood: { backgroundColor: colors.successSoft },
  rank: { backgroundColor: colors.primarySoft },
  rankText: { color: colors.primary },
  chartHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chartTotal: { fontSize: font.body, fontWeight: '700', color: colors.text },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, marginTop: space.sm },
  barBox: { flex: 1, alignItems: 'center', gap: space.xs },
  barTrack: { height: 100, width: '100%', justifyContent: 'flex-end' },
  bar: { width: '100%', borderRadius: 6, backgroundColor: colors.chart },
  barOn: { backgroundColor: colors.primary },
  barEmpty: { backgroundColor: colors.border },
  barLabel: { fontSize: 11, color: colors.muted },
  barLabelOn: { color: colors.primary, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  figure: { flexBasis: '47%', flexGrow: 1, ...surface('card'), borderRadius: radius.md, padding: space.md, gap: 2 },
  figureLabel: { fontSize: font.small, color: colors.muted },
  figureValue: { fontSize: font.title, fontWeight: '700', color: colors.text },
  figureWide: { flexBasis: '100%', paddingVertical: space.lg },
  figureValueWide: { fontSize: 28, fontWeight: '800' },
  figureDetail: { fontSize: 12, color: colors.muted },
}))

const markStyles = sheet(() => ({
  danger: { backgroundColor: colors.dangerSoft },
  warning: { backgroundColor: colors.warningSoft },
  info: { backgroundColor: colors.primarySoft },
}))

const markColors = live(() => ({ danger: colors.danger, warning: colors.warning, info: colors.primary }) as const)
