import {
  ApiError,
  type CreateTenantRequest,
  type FeatureCatalogItem,
  type SavePlanRequest,
  withCore,
  withFeature,
  withoutFeature,
  formatBytes,
  formatDate,
  formatDateTime,
  type FeatureChangeRequest,
  type FeatureChangeResult,
  type PagedResult,
  type PlanView,
  type PlatformDashboard,
  type SystemStatus,
  type TenantDetail,
  type TenantFeature,
  type TenantFeatures,
  type TenantStatus,
  type TenantSummary,
  type TenantUsage,
  type UserSummary,
} from '@ims/shared'
import { useNavigation } from '@react-navigation/native'
import { Image } from 'expo-image'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Alert, FlatList, Switch, Text, View } from 'react-native'
import { useAuth, useMe } from '../authContext'
import { loadErrorOf, messageOf } from '../errors'
import { useDebounced } from '../hooks'
import type { RootScreenProps } from '../navigation'
import { pickPicture, type PictureSource, uploadBusinessLogo } from '../pictures'
import { api } from '../session'
import { colors, font, sheet, space } from '../theme'
import { Badge, type BadgeTone, Button, Card, Chips, Empty, ErrorBox, Field, ListItem, ListScreen, Loading, Muted, Notice, Row, Screen, Title } from '../ui'

/*
 * The app owner's (Super Admin's) screens on the phone: the platform at a glance, the businesses, and for one business
 * its status, usage, features and users; creating a business; making and changing plans.
 * The server checks every platform permission again; these screens only hide what the user may not do.
 */

const statusLabel: Record<TenantStatus, string> = { pending: 'Waiting', active: 'Active', suspended: 'Suspended', deactivated: 'Closed' }
const statusTone: Record<TenantStatus, BadgeTone> = { pending: 'warning', active: 'success', suspended: 'danger', deactivated: 'neutral' }

function StatusBadge({ status }: { status: TenantStatus }) {
  return <Badge label={statusLabel[status] ?? status} tone={statusTone[status]} />
}

function invalidatePlatform(queryClient: ReturnType<typeof useQueryClient>, tenantId?: string) {
  void queryClient.invalidateQueries({ queryKey: ['platform', 'dashboard'] })
  void queryClient.invalidateQueries({ queryKey: ['platform', 'tenants', 'list'] })
  if (tenantId) void queryClient.invalidateQueries({ queryKey: ['platform', 'tenants', tenantId] })
}

// ---- Home ------------------------------------------------------------------------------------------------------

export function PlatformHomeScreen() {
  const me = useMe()
  const { can } = useAuth()
  const navigation = useNavigation()
  const dashboard = useQuery({ queryKey: ['platform', 'dashboard'], queryFn: () => api.getJson<PlatformDashboard>('/api/v1/platform/dashboard') })
  const data = dashboard.data
  if (dashboard.isPending) return <Loading kind="home" />

  const open = (t: TenantSummary) => navigation.navigate('Business', { tenantId: t.id, name: t.displayName })
  return (
    <Screen refreshing={dashboard.isRefetching} onRefresh={() => void dashboard.refetch()}>
      <View>
        <Title>Hello, {me.user.fullName.split(' ')[0]}</Title>
        <Muted>All businesses on the app</Muted>
      </View>
      {can({ permission: 'platform.tenants.manage' }) && <Button label="+ New business" onPress={() => navigation.navigate('NewBusiness')} />}
      {can({ permission: 'platform.plans.manage' }) && <Button label="+ New plan" variant="outline" onPress={() => navigation.navigate('PlanEditor')} />}
      <ErrorBox message={loadErrorOf(dashboard.error)} />
      {data && (
        <>
          <View style={styles.grid}>
            <Figure label="Businesses" value={data.businesses.total} detail={`${data.businesses.newLast30Days} new in 30 days`} />
            <Figure label="Waiting for approval" value={data.businesses.pending} tone={data.businesses.pending > 0 ? 'warning' : undefined} />
            <Figure label="Active" value={data.businesses.active} />
            <Figure label="Suspended" value={data.businesses.suspended} tone={data.businesses.suspended > 0 ? 'danger' : undefined} detail={`${data.businesses.deactivated} closed`} />
            <Figure label="Business users" value={data.users.total} detail={`${data.users.active} active`} />
            <Figure label="Signed in today" value={data.users.signedInToday} detail={`${data.users.signedInLast7Days} in 7 days`} />
          </View>

          <Card>
            <Title>Waiting for approval</Title>
            {data.waiting.length === 0 ? (
              <Muted>No business is waiting.</Muted>
            ) : (
              data.waiting.map((t) => <ListItem key={t.id} title={t.displayName} subtitle={`${t.code} · signed up ${formatDate(t.createdAt)}`} right="›" onPress={() => open(t)} />)
            )}
          </Card>

          <Card>
            <Title>Newest businesses</Title>
            {data.newest.map((t) => (
              <ListItem key={t.id} title={t.displayName} subtitle={`${t.code} · ${formatDate(t.createdAt)}`} right={<StatusBadge status={t.status} />} onPress={() => open(t)} />
            ))}
          </Card>

          <Card>
            <Title>Businesses on each plan</Title>
            {data.plans.map((p) => (
              <Row key={p.planCode ?? 'none'} label={p.planName ?? 'No plan'} value={String(p.tenants)} />
            ))}
          </Card>
        </>
      )}
    </Screen>
  )
}

function Figure({ label, value, detail, tone }: { label: string; value: number; detail?: string; tone?: 'warning' | 'danger' }) {
  return (
    <View style={styles.figure}>
      <Text style={styles.figureLabel}>{label}</Text>
      <Text style={[styles.figureValue, tone === 'warning' && { color: colors.warning }, tone === 'danger' && { color: colors.danger }]}>{value.toLocaleString('en-IN')}</Text>
      {detail ? <Text style={styles.figureDetail}>{detail}</Text> : null}
    </View>
  )
}

// ---- Businesses ------------------------------------------------------------------------------------------------

type StatusFilter = 'all' | TenantStatus

export function BusinessesScreen() {
  const navigation = useNavigation()
  const { can } = useAuth()
  const [text, setText] = useState('')
  const [status, setStatus] = useState<StatusFilter>('all')
  const search = useDebounced(text.trim())
  const list = useInfiniteQuery({
    queryKey: ['platform', 'tenants', 'list', 'mobile', search, status],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ page: String(pageParam), pageSize: '25' })
      if (search) params.set('search', search)
      if (status !== 'all') params.set('status', status)
      return api.getJson<PagedResult<TenantSummary>>(`/api/v1/platform/tenants?${params}`)
    },
    getNextPageParam: (last) => (last.page * last.pageSize < last.totalCount ? last.page + 1 : undefined),
  })
  const rows = list.data?.pages.flatMap((p) => p.items) ?? []

  return (
    <ListScreen>
      <View style={styles.filters}>
        {can({ permission: 'platform.tenants.manage' }) && <Button label="+ New business" onPress={() => navigation.navigate('NewBusiness')} />}
        <Field label="Search" value={text} onChangeText={setText} placeholder="Business name or code" autoCorrect={false} />
        <Chips
          options={[
            { value: 'all', label: 'All' },
            { value: 'pending', label: 'Waiting' },
            { value: 'active', label: 'Active' },
            { value: 'suspended', label: 'Suspended' },
            { value: 'deactivated', label: 'Closed' },
          ]}
          value={status}
          onChange={setStatus}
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
        ListEmptyComponent={list.isPending ? <Loading /> : <Empty icon="businesses" message="No business found." />}
        renderItem={({ item }) => (
          <ListItem
            title={item.displayName}
            subtitle={`${item.code} · ${item.planCode ?? 'no plan'} · ${item.userCount} ${item.userCount === 1 ? 'user' : 'users'}\nLast sign-in ${formatDateTime(item.lastLoginAt)}`}
            subtitleLines={2}
            right={<StatusBadge status={item.status} />}
            onPress={() => navigation.navigate('Business', { tenantId: item.id, name: item.displayName })}
          />
        )}
      />
    </ListScreen>
  )
}

// ---- One business ----------------------------------------------------------------------------------------------

/** The status changes the server allows from each status (Domain TenantLifecycle). */
const transitions: Record<TenantStatus, { to: TenantStatus; label: string; danger?: boolean }[]> = {
  pending: [
    { to: 'active', label: 'Approve' },
    { to: 'deactivated', label: 'Reject', danger: true },
  ],
  active: [
    { to: 'suspended', label: 'Suspend', danger: true },
    { to: 'deactivated', label: 'Close for good', danger: true },
  ],
  suspended: [
    { to: 'active', label: 'Reactivate' },
    { to: 'deactivated', label: 'Close for good', danger: true },
  ],
  deactivated: [],
}

const consequences: Record<TenantStatus, string> = {
  active: 'Its users can sign in and work again.',
  suspended: 'Its users cannot sign in or use the app until you reactivate it. No data is removed.',
  deactivated: 'This is final: its users can never sign in again. Its records are kept.',
  pending: '',
}

export function BusinessScreen({ route, navigation }: RootScreenProps<'Business'>) {
  const { tenantId, name } = route.params
  const { can } = useAuth()
  const queryClient = useQueryClient()
  const detail = useQuery({ queryKey: ['platform', 'tenants', tenantId, 'detail'], queryFn: () => api.getJson<TenantDetail>(`/api/v1/platform/tenants/${tenantId}`) })
  const usage = useQuery({ queryKey: ['platform', 'tenants', tenantId, 'usage'], queryFn: () => api.getJson<TenantUsage>(`/api/v1/platform/tenants/${tenantId}/usage`) })
  const [action, setAction] = useState<{ to: TenantStatus; label: string } | null>(null)
  const [reason, setReason] = useState('')
  const change = useMutation({
    mutationFn: (body: { status: TenantStatus; reason: string | null }) => api.send<TenantDetail>('POST', `/api/v1/platform/tenants/${tenantId}/status`, body),
    onSuccess: (updated) => {
      queryClient.setQueryData(['platform', 'tenants', tenantId, 'detail'], updated)
      invalidatePlatform(queryClient)
      setAction(null)
      setReason('')
    },
  })

  if (detail.isPending) return <Loading />
  const data = detail.data
  const canManage = can({ permission: 'platform.tenants.manage' })
  const u = usage.data
  const p = data?.profile

  return (
    <Screen refreshing={detail.isRefetching} onRefresh={() => (void detail.refetch(), void usage.refetch())}>
      <ErrorBox message={loadErrorOf(detail.error)} />
      {data && p && (
        <>
          <Card>
            <View style={styles.titleRow}>
              <Title>{p.displayName || name}</Title>
              <StatusBadge status={data.status} />
            </View>
            <Row label="Code" value={data.code} />
            <Row label="Plan" value={data.planCode ?? '—'} />
            <Row label="Created" value={formatDate(data.createdAt)} />
            {data.statusReason && data.status !== 'active' ? <Notice message={`Reason: ${data.statusReason}`} tone="warning" /> : null}
          </Card>

          {canManage && transitions[data.status].length > 0 && (
            <Card>
              {action ? (
                <>
                  <Title>
                    {action.label} {p.displayName}?
                  </Title>
                  <Muted>{consequences[action.to]}</Muted>
                  <Field label="Reason (optional)" value={reason} onChangeText={setReason} maxLength={500} hint="Kept in the audit log and shown on this page." />
                  <ErrorBox message={change.error ? messageOf(change.error) : null} />
                  <Button
                    label={action.label}
                    variant={action.to === 'active' ? 'primary' : 'danger'}
                    busy={change.isPending}
                    onPress={() => change.mutate({ status: action.to, reason: reason.trim() || null })}
                  />
                  <Button label="Cancel" variant="outline" onPress={() => (change.reset(), setAction(null))} />
                </>
              ) : (
                transitions[data.status].map((t) => <Button key={t.to} label={t.label} variant={t.danger ? 'outline' : 'primary'} onPress={() => setAction(t)} />)
              )}
            </Card>
          )}

          <Card>
            <Title>Usage</Title>
            <Muted>Only counts. The business's bills, customers and prices stay private.</Muted>
            {u ? (
              <>
                <Row label="Users" value={`${u.activeUsers} active of ${u.users}`} />
                <Row label="Products" value={`${u.activeProducts} active of ${u.products}`} />
                <Row label="Customers" value={u.customers.toLocaleString('en-IN')} />
                <Row label="Bills" value={`${u.invoices.toLocaleString('en-IN')} (${u.invoicesLast30Days.toLocaleString('en-IN')} in 30 days)`} />
                <Row label="Branches · warehouses" value={`${u.branches} · ${u.warehouses}`} />
                <Row label="Phones in use" value={String(u.devices)} />
                <Row label="Pictures and files" value={`${u.storedFiles} · ${formatBytes(u.storageBytes)}`} />
                <Row label="Last sign-in" value={formatDateTime(u.lastSignInAt)} />
                <Row label="Last activity" value={formatDateTime(u.lastActivityAt)} />
              </>
            ) : (
              <ErrorBox message={loadErrorOf(usage.error)} />
            )}
          </Card>

          <Card>
            <ListItem title="Features" subtitle={u ? `${u.featuresOn} switched on · plan ${data.planCode ?? '—'}` : 'Switch features on or off, or give a plan'} right="›" onPress={() => navigation.navigate('BusinessFeatures', { tenantId, name: p.displayName })} />
            <ListItem title="Users" subtitle="See the users; reset a password" right="›" onPress={() => navigation.navigate('BusinessUsers', { tenantId, name: p.displayName })} />
          </Card>

          <Card>
            <Title>Contact</Title>
            <Row label="Legal name" value={p.legalName} />
            <Row label="Phone" value={p.phone ?? '—'} />
            <Row label="E-mail" value={p.email ?? '—'} />
            <Row label="City" value={[p.city, p.postalCode].filter(Boolean).join(' ') || '—'} />
            <Row label="GSTIN" value={p.gstin ?? '—'} />
            <Muted>To change these details or the logo, use the website.</Muted>
          </Card>
        </>
      )}
    </Screen>
  )
}

// ---- Features of one business ----------------------------------------------------------------------------------

export function BusinessFeaturesScreen({ route }: RootScreenProps<'BusinessFeatures'>) {
  const { tenantId } = route.params
  const { can } = useAuth()
  const queryClient = useQueryClient()
  const features = useQuery({ queryKey: ['platform', 'tenants', tenantId, 'features'], queryFn: () => api.getJson<TenantFeatures>(`/api/v1/platform/tenants/${tenantId}/features`) })
  const plans = useQuery({ queryKey: ['platform', 'plans'], queryFn: () => api.getJson<PlanView[]>('/api/v1/platform/plans') })
  const detail = useQuery({ queryKey: ['platform', 'tenants', tenantId, 'detail'], queryFn: () => api.getJson<TenantDetail>(`/api/v1/platform/tenants/${tenantId}`) })
  const [plan, setPlan] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const canManage = can({ permission: 'platform.features.manage' })

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['platform', 'tenants', tenantId] })
    invalidatePlatform(queryClient)
  }
  const toggle = useMutation({
    mutationFn: ({ code, body }: { code: string; body: FeatureChangeRequest }) =>
      api.send<FeatureChangeResult>('PUT', `/api/v1/platform/tenants/${tenantId}/features/${encodeURIComponent(code)}`, body),
    onSuccess: (result) => {
      refresh()
      setDone(describeChanges(result, names))
    },
  })
  const apply = useMutation({
    mutationFn: (planCode: string) => api.send<FeatureChangeResult>('POST', `/api/v1/platform/tenants/${tenantId}/plan`, { planCode, remarks: 'From the phone app' }),
    onSuccess: (result) => {
      refresh()
      setPlan(null)
      setDone(result.changes.length === 0 ? 'The plan is applied. No feature changed.' : `The plan is applied. ${describeChanges(result, names)}`)
    },
  })

  if (features.isPending) return <Loading />
  const list = features.data?.features ?? []
  const names = new Map(list.map((f) => [f.code, f.name]))
  const modules = [...new Set(list.map((f) => f.module))]
  const currentPlan = plan ?? detail.data?.planCode ?? null

  const change = (feature: TenantFeature, enable: boolean) => {
    setDone(null)
    toggle.mutate(
      { code: feature.code, body: { enable, remarks: 'From the phone app' } },
      {
        onError: (error) => {
          const problem = error instanceof ApiError ? error.problem : undefined
          if (problem?.code === 'missing_dependencies') {
            const missing = (problem.missing as string[][] | undefined) ?? []
            Alert.alert(`Switch on ${feature.name}?`, `It needs ${missing.map((g) => g.map((c) => names.get(c) ?? c).join(' or ')).join(' and ')}. Switch those on too?`, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Switch on all', onPress: () => toggle.mutate({ code: feature.code, body: { enable, autoEnableDependencies: true, remarks: 'From the phone app' } }) },
            ])
          } else if (problem?.code === 'has_dependents') {
            const dependents = (problem.dependents as string[] | undefined) ?? []
            Alert.alert(`Switch off ${feature.name}?`, `These need it and will be switched off too: ${dependents.map((c) => names.get(c) ?? c).join(', ')}. Their data is kept.`, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Switch off all', style: 'destructive', onPress: () => toggle.mutate({ code: feature.code, body: { enable, cascadeDisable: true, remarks: 'From the phone app' } }) },
            ])
          }
        },
      },
    )
  }

  const problemCode = toggle.error instanceof ApiError ? toggle.error.code : undefined
  const toggleError = toggle.error && problemCode !== 'missing_dependencies' && problemCode !== 'has_dependents' ? messageOf(toggle.error) : null

  return (
    <Screen refreshing={features.isRefetching} onRefresh={() => void features.refetch()}>
      <ErrorBox message={loadErrorOf(features.error)} />
      {done ? <Notice message={done} tone="success" /> : null}
      <ErrorBox message={toggleError ?? (apply.error ? messageOf(apply.error) : null)} />

      {canManage && plans.data && (
        <Card>
          <Title>Plan</Title>
          <Chips options={plans.data.map((p) => ({ value: p.code, label: p.name }))} value={currentPlan ?? ''} onChange={setPlan} />
          {plan && plan !== detail.data?.planCode ? (
            <>
              <Muted>Applying a plan switches this business's features to match it. Data of features switched off is kept.</Muted>
              <Button
                label={`Apply plan ${plans.data.find((p) => p.code === plan)?.name ?? plan}`}
                busy={apply.isPending}
                onPress={() =>
                  Alert.alert('Apply this plan?', 'The business gets exactly the features of the plan.', [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Apply', onPress: () => apply.mutate(plan) },
                  ])
                }
              />
            </>
          ) : null}
        </Card>
      )}

      {modules.map((module) => (
        <Card key={module}>
          <Title>{module}</Title>
          {list
            .filter((f) => f.module === module)
            .map((f) => (
              <View key={f.code} style={styles.featureRow}>
                <View style={styles.featureText}>
                  <Text style={styles.featureName}>{f.name}</Text>
                  <Text style={styles.featureHint}>
                    {f.isCore ? 'Always on' : f.isSwitchedOn && !f.isEffective ? 'On, but waiting for a feature it needs' : f.description ?? ''}
                  </Text>
                </View>
                <Switch
                  accessibilityLabel={`${f.name} ${f.isSwitchedOn ? 'on' : 'off'}`}
                  value={f.isSwitchedOn}
                  disabled={f.isCore || !canManage || toggle.isPending}
                  onValueChange={(on) => change(f, on)}
                />
              </View>
            ))}
        </Card>
      ))}
      <Muted>Switching a feature off never deletes the business's data. It comes back when you switch it on again.</Muted>
    </Screen>
  )
}

function describeChanges(result: FeatureChangeResult, names: Map<string, string>): string {
  if (result.changes.length === 0) return 'Nothing changed.'
  const on = result.changes.filter((c) => c.enabled).map((c) => names.get(c.code) ?? c.code)
  const off = result.changes.filter((c) => !c.enabled).map((c) => names.get(c.code) ?? c.code)
  return [on.length ? `Switched on: ${on.join(', ')}.` : '', off.length ? `Switched off: ${off.join(', ')}.` : ''].filter(Boolean).join(' ')
}

// ---- Users of one business -------------------------------------------------------------------------------------

export function BusinessUsersScreen({ route }: RootScreenProps<'BusinessUsers'>) {
  const { tenantId } = route.params
  const { can } = useAuth()
  const users = useQuery({
    queryKey: ['platform', 'tenants', tenantId, 'users', 'mobile'],
    queryFn: () => api.getJson<PagedResult<UserSummary>>(`/api/v1/platform/tenants/${tenantId}/users?pageSize=100`),
  })
  const [open, setOpen] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [done, setDone] = useState<string | null>(null)
  const reset = useMutation({
    mutationFn: ({ userId, temporaryPassword }: { userId: string; temporaryPassword: string }) =>
      api.send('POST', `/api/v1/platform/tenants/${tenantId}/users/${userId}/reset-password`, { temporaryPassword }),
    onSuccess: (_, { userId }) => {
      const user = users.data?.items.find((u) => u.id === userId)
      setDone(`${user?.fullName ?? 'The user'} must sign in with the temporary password and then choose a new one. Tell it to them in person or by phone.`)
      setOpen(null)
      setPassword('')
      void users.refetch()
    },
  })
  const canReset = can({ permission: 'platform.users.reset_password' })

  if (users.isPending) return <Loading />
  return (
    <Screen refreshing={users.isRefetching} onRefresh={() => void users.refetch()}>
      <ErrorBox message={loadErrorOf(users.error)} />
      {done ? <Notice message={done} tone="success" /> : null}
      <Muted>The business manages its own users. Here you can only set a temporary password, for example when the owner is locked out.</Muted>
      {(users.data?.items ?? []).map((user) => (
        <Card key={user.id}>
          <ListItem
            title={user.fullName}
            subtitle={`${user.userName} · ${user.roles.join(', ') || 'no role'}\nLast sign-in ${formatDateTime(user.lastLoginAt)}`}
            subtitleLines={2}
            right={<Badge label={!user.isActive ? 'Inactive' : user.isLockedOut ? 'Locked' : 'Active'} tone={!user.isActive ? 'neutral' : user.isLockedOut ? 'danger' : 'success'} />}
            onPress={canReset ? () => (reset.reset(), setPassword(''), setDone(null), setOpen(open === user.id ? null : user.id)) : undefined}
          />
          {open === user.id && (
            <>
              <Field label="Temporary password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" hint="They must change it when they sign in." />
              <ErrorBox message={reset.error ? messageOf(reset.error) : null} />
              <Button label="Set temporary password" busy={reset.isPending} disabled={password.length === 0} onPress={() => reset.mutate({ userId: user.id, temporaryPassword: password })} />
            </>
          )}
        </Card>
      ))}
      {canReset && (users.data?.items.length ?? 0) > 0 ? <Muted>Tap a user to set a temporary password.</Muted> : null}
    </Screen>
  )
}

// ---- Plans and system ------------------------------------------------------------------------------------------

export function PlansScreen() {
  const navigation = useNavigation()
  const { can } = useAuth()
  const canManage = can({ permission: 'platform.plans.manage' })
  const plans = useQuery({ queryKey: ['platform', 'plans'], queryFn: () => api.getJson<PlanView[]>('/api/v1/platform/plans') })
  if (plans.isPending) return <Loading />
  return (
    <Screen refreshing={plans.isRefetching} onRefresh={() => void plans.refetch()}>
      <ErrorBox message={loadErrorOf(plans.error)} />
      {canManage && <Button label="+ New plan" onPress={() => navigation.navigate('PlanEditor')} />}
      {(plans.data ?? []).map((p) => (
        <Card key={p.id}>
          <View style={styles.titleRow}>
            <Title>{p.name}</Title>
            {p.isDefault ? <Badge label="Default" tone="success" /> : null}
          </View>
          {p.description ? <Muted>{p.description}</Muted> : null}
          <Row label="Businesses" value={String(p.tenantCount ?? 0)} />
          <Row label="Features" value={String(p.features.length)} />
          <Muted>{p.features.join(', ')}</Muted>
          {canManage && <Button label="Edit plan" variant="outline" onPress={() => navigation.navigate('PlanEditor', { code: p.code })} />}
        </Card>
      ))}
      <Muted>To give a plan to a business: open the business → Features → Plan.</Muted>
    </Screen>
  )
}

export function SystemScreen() {
  const status = useQuery({ queryKey: ['platform', 'system'], queryFn: () => api.getJson<SystemStatus>('/api/v1/platform/system') })
  if (status.isPending) return <Loading />
  const s = status.data
  return (
    <Screen refreshing={status.isRefetching} onRefresh={() => void status.refetch()}>
      <ErrorBox message={loadErrorOf(status.error)} />
      {s && (
        <>
          {!s.database.ok ? <ErrorBox message={s.database.problem ?? 'The database has a problem.'} /> : null}
          <Card>
            <Title>Server</Title>
            <Row label="App version" value={s.appVersion} />
            <Row label="Running as" value={s.environment} />
            <Row label="Started" value={formatDateTime(s.startedAt)} />
          </Card>
          <Card>
            <Title>Database</Title>
            <Row label="Status" value={s.database.ok ? 'Working' : 'Not answering'} strong />
            <Row label="Version" value={s.database.version ?? '—'} />
            <Row label="Size" value={formatBytes(s.database.sizeBytes)} />
          </Card>
          <Card>
            <Title>Messages (all businesses)</Title>
            <Row label="E-mails waiting" value={String(s.messages.emailsWaiting)} />
            <Row label="E-mails not sent (7 days)" value={String(s.messages.emailsFailedLast7Days)} />
            <Row label="WhatsApp waiting" value={String(s.messages.whatsAppWaiting)} />
            <Row label="WhatsApp not sent (7 days)" value={String(s.messages.whatsAppFailedLast7Days)} />
            <Row label="Platform mailbox" value={s.platformEmailConfigured ? 'Set up' : 'Not set up'} />
          </Card>
          <Card>
            <Title>Pictures and files</Title>
            <Row label="Files" value={s.storedFiles.toLocaleString('en-IN')} />
            <Row label="Space used" value={formatBytes(s.storageBytes)} />
          </Card>
        </>
      )}
    </Screen>
  )
}

const styles = sheet(() => ({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  figure: { flexBasis: '47%', flexGrow: 1, backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: space.md, gap: 2 },
  figureLabel: { fontSize: font.small, color: colors.muted },
  figureValue: { fontSize: font.big, fontWeight: '700', color: colors.text },
  figureDetail: { fontSize: 12, color: colors.muted },
  filters: { padding: space.lg, paddingBottom: space.sm, gap: space.sm },
  list: { paddingHorizontal: space.lg, paddingBottom: space.xl * 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  featureText: { flex: 1 },
  featureName: { fontSize: font.body, fontWeight: '600', color: colors.text },
  featureHint: { fontSize: 12, color: colors.muted },
  logo: { width: 120, height: 120, alignSelf: 'center', borderRadius: 12, backgroundColor: colors.background },
  buttons: { flexDirection: 'row', gap: space.sm },
  flex: { flex: 1 },
}))

// ---- New business ----------------------------------------------------------------------------------------------

/** The app owner creates a business: it starts active, and its owner signs in with a temporary password. */
export function NewBusinessScreen({ navigation }: RootScreenProps<'NewBusiness'>) {
  const queryClient = useQueryClient()
  const plans = useQuery({ queryKey: ['platform', 'plans'], queryFn: () => api.getJson<PlanView[]>('/api/v1/platform/plans') })
  const [legalName, setLegalName] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [code, setCode] = useState('')
  const [planCode, setPlanCode] = useState('')
  const [fullName, setFullName] = useState('')
  const [userName, setUserName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [logo, setLogo] = useState<string | null>(null)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const create = useMutation({
    // The logo goes up right after the business is made; if only the logo fails, it can be added on the website later.
    mutationFn: async (body: CreateTenantRequest) => {
      const tenant = await api.send<TenantDetail>('POST', '/api/v1/platform/tenants', body)
      let logoFailed = false
      if (logo) await uploadBusinessLogo(tenant.id, logo).catch(() => (logoFailed = true))
      return { tenant, logoFailed }
    },
    onSuccess: ({ tenant, logoFailed }, body) => {
      invalidatePlatform(queryClient)
      Alert.alert(
        'Business created',
        `Give the owner the user name ${body.admin.userName} and the temporary password. They must choose a new password when they sign in.${logoFailed ? '\n\nThe logo could not be uploaded. Add it on the website.' : ''}`,
      )
      navigation.replace('Business', { tenantId: tenant.id, name: tenant.profile.displayName })
    },
  })

  const choose = async (source: PictureSource) => {
    try {
      const uri = await pickPicture(source)
      if (uri) setLogo(uri)
    } catch (error) {
      Alert.alert('Picture', messageOf(error))
    }
  }

  const save = () => {
    const found: Record<string, string> = {}
    const tenantCode = code.trim().toUpperCase()
    if (!legalName.trim()) found.legalName = 'Type the legal name.'
    if (!/^[A-Z][A-Z0-9-]{2,29}$/.test(tenantCode)) found.tenantCode = 'Use 3–30 letters, digits or -, starting with a letter.'
    if (!fullName.trim()) found.fullName = "Type the owner's name."
    if (!userName.trim()) found.userName = 'Type a user name.'
    if (password.length < 10) found.password = 'At least 10 characters, with a lowercase letter and a digit.'
    setProblems(found)
    if (Object.keys(found).length > 0) return
    create.mutate({
      tenantCode,
      legalName: legalName.trim(),
      displayName: displayName.trim() || legalName.trim(),
      planCode: planCode || null,
      admin: { fullName: fullName.trim(), userName: userName.trim(), email: email.trim() || null, phone: phone.trim() || null, password },
    })
  }

  return (
    <Screen>
      <Muted>The business starts active. Its owner signs in with the temporary password and must change it.</Muted>
      <Card>
        <Title>Business</Title>
        <Field label="Legal name" value={legalName} onChangeText={setLegalName} error={problems.legalName} />
        <Field label="Business name" value={displayName} onChangeText={setDisplayName} hint="Leave empty to use the legal name." />
        <Field
          label="Business code"
          value={code}
          onChangeText={(t) => setCode(t.toUpperCase())}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={30}
          error={problems.tenantCode}
          hint="3–30 letters, digits or -. It cannot be changed later."
        />
        {plans.data ? (
          <Chips
            label="Plan"
            options={[{ value: '', label: 'Default plan' }, ...plans.data.map((p) => ({ value: p.code, label: p.isDefault ? `${p.name} (default)` : p.name }))]}
            value={planCode}
            onChange={setPlanCode}
          />
        ) : null}
      </Card>

      <Card>
        <Title>Logo (optional)</Title>
        {logo ? <Image source={{ uri: logo }} contentFit="contain" style={styles.logo} accessibilityLabel="The chosen logo" /> : <Muted>It can also be added later on the website.</Muted>}
        <View style={styles.buttons}>
          <Button label="Take photo" variant="outline" style={styles.flex} onPress={() => void choose('camera')} />
          <Button label="Choose photo" variant="outline" style={styles.flex} onPress={() => void choose('library')} />
        </View>
        {logo ? <Button label="Remove logo" variant="outline" onPress={() => setLogo(null)} /> : null}
      </Card>

      <Card>
        <Title>Owner account</Title>
        <Field label="Full name" value={fullName} onChangeText={setFullName} error={problems.fullName} />
        <Field label="User name" value={userName} onChangeText={setUserName} autoCapitalize="none" autoCorrect={false} error={problems.userName} />
        <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
        <Field label="Mobile" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        <Field
          label="Temporary password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          error={problems.password}
          hint="At least 10 characters, with a lowercase letter and a digit."
        />
      </Card>

      <ErrorBox message={create.error ? messageOf(create.error) : null} />
      <Button label="Create business" busy={create.isPending} onPress={save} />
    </Screen>
  )
}

// ---- New plan / edit plan --------------------------------------------------------------------------------------

/** Make a plan or change one. Ticking a feature also ticks what it needs; the server checks the same rule. */
export function PlanEditorScreen({ route, navigation }: RootScreenProps<'PlanEditor'>) {
  const editing = route.params?.code ?? null
  const queryClient = useQueryClient()
  const plans = useQuery({ queryKey: ['platform', 'plans'], queryFn: () => api.getJson<PlanView[]>('/api/v1/platform/plans') })
  const catalog = useQuery({
    queryKey: ['platform', 'features', 'catalog'],
    queryFn: () => api.getJson<FeatureCatalogItem[]>('/api/v1/platform/features'),
    staleTime: Infinity,
  })
  const plan = editing ? plans.data?.find((p) => p.code === editing) : undefined
  if (plans.isPending || catalog.isPending) return <Loading />
  if (!catalog.data || (editing && !plan)) return <Screen><ErrorBox message={loadErrorOf(catalog.error ?? plans.error) ?? 'The plan was not found.'} /></Screen>
  return (
    <PlanForm
      key={plan?.id ?? 'new'}
      plan={plan ?? null}
      catalog={catalog.data}
      onSaved={() => {
        void queryClient.invalidateQueries({ queryKey: ['platform', 'plans'] })
        void queryClient.invalidateQueries({ queryKey: ['platform', 'dashboard'] })
        navigation.goBack()
      }}
    />
  )
}

function PlanForm({ plan, catalog, onSaved }: { plan: PlanView | null; catalog: FeatureCatalogItem[]; onSaved: () => void }) {
  const [code, setCode] = useState('')
  const [name, setName] = useState(plan?.name ?? '')
  const [description, setDescription] = useState(plan?.description ?? '')
  const [isDefault, setIsDefault] = useState(plan?.isDefault ?? false)
  const [selected, setSelected] = useState(() => withCore(catalog, new Set(plan?.features ?? [])))
  const [problems, setProblems] = useState<Record<string, string>>({})
  const save = useMutation({
    mutationFn: (body: SavePlanRequest) =>
      plan ? api.send<PlanView>('PUT', `/api/v1/platform/plans/${plan.code}`, body) : api.send<PlanView>('POST', '/api/v1/platform/plans', body),
    onSuccess: onSaved,
  })
  const modules = [...new Set(catalog.map((f) => f.module))]
  const nameOf = (c: string) => catalog.find((f) => f.code === c)?.name ?? c

  const submit = () => {
    const found: Record<string, string> = {}
    const planCode = code.trim().toUpperCase()
    if (!plan && !/^[A-Z][A-Z0-9_]{1,29}$/.test(planCode)) found.code = 'Use 2–30 letters, digits or _, starting with a letter.'
    if (!name.trim()) found.name = 'Type a name for the plan.'
    setProblems(found)
    if (Object.keys(found).length > 0) return
    save.mutate({ code: plan ? null : planCode, name: name.trim(), description: description.trim() || null, isDefault, features: [...selected] })
  }

  return (
    <Screen>
      <Muted>Businesses already on this plan keep their features until you apply the plan to them again (the business → Features → Plan).</Muted>
      <Card>
        {!plan && (
          <Field
            label="Code"
            value={code}
            onChangeText={(t) => setCode(t.toUpperCase())}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={30}
            error={problems.code}
            hint="Short, in capitals, for example GOLD. It cannot be changed later."
          />
        )}
        <Field label="Name" value={name} onChangeText={setName} maxLength={100} error={problems.name} />
        <Field label="Description" value={description} onChangeText={setDescription} maxLength={500} multiline />
        <View style={styles.featureRow}>
          <View style={styles.featureText}>
            <Text style={styles.featureName}>Default plan for new sign-ups</Text>
            {plan?.isDefault ? <Text style={styles.featureHint}>To change it, make another plan the default.</Text> : null}
          </View>
          <Switch accessibilityLabel="Default plan" value={isDefault} disabled={plan?.isDefault} onValueChange={setIsDefault} />
        </View>
      </Card>

      <Muted>Features ({selected.size}). Switching one on also switches on the features it needs.</Muted>
      {modules.map((module) => (
        <Card key={module}>
          <Title>{module}</Title>
          {catalog
            .filter((f) => f.module === module)
            .map((f) => (
              <View key={f.code} style={styles.featureRow}>
                <View style={styles.featureText}>
                  <Text style={styles.featureName}>{f.name}</Text>
                  <Text style={styles.featureHint}>
                    {f.isCore ? 'Always on' : f.requiresAll.length > 0 ? `Needs ${f.requiresAll.map((g) => g.map(nameOf).join(' or ')).join(' and ')}` : ''}
                  </Text>
                </View>
                <Switch
                  accessibilityLabel={f.name}
                  value={selected.has(f.code)}
                  disabled={f.isCore}
                  onValueChange={(on) => setSelected((current) => (on ? withFeature(catalog, current, f.code) : withoutFeature(catalog, current, f.code)))}
                />
              </View>
            ))}
        </Card>
      ))}

      <ErrorBox message={save.error ? messageOf(save.error) : null} />
      <Button label={plan ? 'Save plan' : 'Create plan'} busy={save.isPending} onPress={submit} />
    </Screen>
  )
}
