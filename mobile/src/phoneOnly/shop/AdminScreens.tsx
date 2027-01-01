import { formatDateTime, type PermissionOverride, type PermissionView, type RoleView, type UserDetail } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { messageOf } from '../../errors'
import { useLanguage, useT } from '../../i18n'
import type { RootScreenProps } from '../../navigation'
import { colors, font, radius, sheet, space } from '../../theme'
import { copyCode } from '../../copy'
import { Avatar, PhotoPicker } from '../../ProfilePhoto'
import { Badge, Button, Card, Empty, ErrorBox, Field, ListItem, Loading, Muted, Notice, Screen, Segmented, Title } from '../../ui'
import { CodeBox } from '../widgets'
import {
  createRole,
  createUser,
  deleteRole,
  getUser,
  listRoles,
  listUsers,
  permissionViews,
  resetUserPassword,
  setUserActive,
  setUserEmail,
  setUserPhoto,
  setUserOverrides,
  setUserRoles,
  unlockUser,
  updateRole,
} from './admin'
import { emailCodesReady, sendWelcome } from './emailCode'
import { MIN_PASSWORD } from './identity'
import { useLicence } from './licenceContext'
import { joinPackageOf, makeJoinPackage, removeJoinPackage, savedShopCode, showShopCode, staffSignInReady } from './phones/shopCode'
import { useShopSession } from './sessionContext'

/**
 * The shop's people and roles (ADR 0018 on the phone): the same rules and words as the website's User Management.
 * Every change is checked again in admin.ts against the signed-in person's own permissions.
 */

/** Departments as the website shows them (RolesPage.tsx). */
const DEPARTMENTS: { key: string; label: string }[] = [
  { key: 'General', label: 'General' },
  { key: 'Catalog', label: 'Products' },
  { key: 'Inventory', label: 'Inventory' },
  { key: 'Sales', label: 'Sales' },
  { key: 'Purchasing', label: 'Purchasing' },
  { key: 'Tax', label: 'GST' },
  { key: 'Finance', label: 'Finance' },
  { key: 'Organisation', label: 'Branches' },
  { key: 'Reports', label: 'Reports' },
  { key: 'System', label: 'System' },
  { key: 'Mobile', label: 'Mobile' },
]

type Level = 'none' | 'view' | 'full' | 'custom'

function levelOf(items: PermissionView[], ticked: ReadonlySet<string>): Level {
  const on = items.filter((p) => ticked.has(p.code))
  if (on.length === 0) return 'none'
  if (on.length === items.length) return 'full'
  const views = items.filter((p) => p.isView)
  if (views.length > 0 && on.length === views.length && on.every((p) => p.isView)) return 'view'
  return 'custom'
}

function useActor() {
  const session = useShopSession()
  if (!session.context) throw new Error('Not signed in')
  return { session, actor: session.context }
}

/** Staff sign-in with a Shop code (ADR 0029): only the owner's main phone makes the packages. */
function useOwnPhoneOption() {
  const { session } = useActor()
  const licence = useLicence()
  return { ready: session.place === 'main' && staffSignInReady(licence.entry), entry: licence.entry }
}

/** "Let them sign in on their own phone": on by default where the shop can do it. */
function OwnPhoneToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const t = useT()
  return (
    <Toggle
      label={t('Let them sign in on their own phone')}
      detail={t('They install the app, tap Staff sign-in, and type the Shop code, user name and password. Needs the internet once, on both phones.')}
      on={on}
      onPress={() => onChange(!on)}
    />
  )
}

/** What to tell the person after the package is saved, or why it was not. */
function ownPhoneMessage(t: ReturnType<typeof useT>, result: OwnPhoneResult): string {
  if (result.error) return t('They cannot sign in on their own phone yet: {problem}', { problem: t(result.error) })
  return result.shopCode ? t('Shop code: {code}. They can sign in on their own phone for 30 days.', { code: showShopCode(result.shopCode) }) : ''
}

type OwnPhoneResult = { shopCode?: string; error?: string }
type WelcomeResult = { sentTo?: string; error?: string }

/** The welcome e-mail (ADR 0030): a failure does not undo adding the person, it is only shown. */
async function tryWelcome(person: { email: string; userName: string }, lang: string, shopCode: string | null): Promise<WelcomeResult> {
  try {
    return { sentTo: await sendWelcome(person, lang, shopCode) }
  } catch (e) {
    return { error: messageOf(e) }
  }
}

function welcomeMessage(t: ReturnType<typeof useT>, result: WelcomeResult): string {
  return result.sentTo ? t('A welcome e-mail went to {email}.', { email: result.sentTo }) : t('The welcome e-mail was not sent: {problem}', { problem: t(result.error ?? '') })
}

async function tryJoinPackage(user: { id: string; userName: string; fullName: string }, password: string, entry: Parameters<typeof makeJoinPackage>[2]): Promise<OwnPhoneResult> {
  try {
    return { shopCode: await makeJoinPackage(user, password, entry) }
  } catch (e) {
    return { error: messageOf(e) }
  }
}

function Toggle({ label, detail, on, onPress, disabled }: { label: string; detail?: string | null; on: boolean; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled }} style={[styles.toggle, disabled && styles.disabled]}>
      <View style={[styles.box, on && styles.boxOn]}>{on ? <Text style={styles.tick}>✓</Text> : null}</View>
      <View style={styles.flex}>
        <Text style={styles.toggleLabel}>{label}</Text>
        {detail ? <Muted>{detail}</Muted> : null}
      </View>
    </Pressable>
  )
}

// ---- Users ----

export function ShopUsersScreen({ navigation }: RootScreenProps<'ShopUsers'>) {
  const t = useT()
  const { session, actor } = useActor()
  const users = useQuery({ queryKey: ['shop', 'users'], queryFn: () => listUsers(actor) })
  const roles = useQuery({ queryKey: ['shop', 'roles'], queryFn: () => listRoles(actor) })
  const roleName = (code: string) => roles.data?.find((r) => r.code === code)?.name ?? code

  if (users.isPending) return <Loading />
  return (
    <Screen refreshing={users.isRefetching} onRefresh={() => void users.refetch()}>
      <ErrorBox message={users.error ? messageOf(users.error) : null} />
      {session.can({ permission: 'users.manage' }) && <Button label={t('+ Add user')} onPress={() => navigation.navigate('ShopUser', { name: t('New user') })} />}
      <Button label={t('Roles')} variant="outline" onPress={() => navigation.navigate('ShopRoles')} />
      <Card>
        {(users.data ?? []).map((u) => (
          <ListItem
            key={u.id}
            left={<Avatar userId={u.id} photoId={u.photoId} name={u.fullName} size={40} />}
            title={u.fullName}
            subtitle={`${u.userName} · ${u.roles.map(roleName).join(', ')}`}
            right={!u.isActive ? <Badge label={t('Off')} tone="neutral" /> : u.isLockedOut ? <Badge label={t('Locked')} tone="danger" /> : u.mustChangePassword ? <Badge label={t('New password')} tone="warning" /> : '›'}
            onPress={() => navigation.navigate('ShopUser', { userId: u.id, name: u.fullName })}
          />
        ))}
      </Card>
    </Screen>
  )
}

export function ShopUserScreen({ route, navigation }: RootScreenProps<'ShopUser'>) {
  const userId = route.params.userId
  return userId ? <EditUser userId={userId} /> : <NewUser onSaved={(user) => navigation.replace('ShopUser', { userId: user.id, name: user.fullName })} />
}

function RolePicker({ roles, chosen, onChange, disabled }: { roles: RoleView[]; chosen: ReadonlySet<string>; onChange: (next: Set<string>) => void; disabled?: boolean }) {
  const t = useT()
  return (
    <>
      {roles.map((r) => (
        <Toggle
          key={r.code}
          label={t(r.name)}
          detail={r.description ? t(r.description) : null}
          on={chosen.has(r.code)}
          disabled={disabled}
          onPress={() => {
            const next = new Set(chosen)
            if (next.has(r.code)) next.delete(r.code)
            else next.add(r.code)
            onChange(next)
          }}
        />
      ))}
    </>
  )
}

function NewUser({ onSaved }: { onSaved: (user: UserDetail) => void }) {
  const t = useT()
  const { actor } = useActor()
  const queryClient = useQueryClient()
  const roles = useQuery({ queryKey: ['shop', 'roles'], queryFn: () => listRoles(actor) })
  const [fullName, setFullName] = useState('')
  const [userName, setUserName] = useState('')
  const [password, setPassword] = useState('')
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(['BILLING_OPERATOR']))
  const [email, setEmail] = useState('')
  const language = useLanguage()
  const ownPhone = useOwnPhoneOption()
  const [own, setOwn] = useState(true)
  const [photo, setPhoto] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: async () => {
      let user = await createUser(actor, { fullName, userName, email: email.trim() || null, temporaryPassword: password, roles: [...chosen] })
      // Before their phone's copy is made, so it has the picture too. A picture that cannot be saved does not lose the person.
      if (photo) user = await setUserPhoto(actor, user.id, photo).catch(() => user)
      const result = ownPhone.ready && own ? await tryJoinPackage(user, password, ownPhone.entry) : {}
      const welcome = user.email && emailCodesReady() ? await tryWelcome({ email: user.email, userName: user.userName }, language, result.shopCode ?? null) : null
      return { user, result, welcome }
    },
    onSuccess: ({ user, result, welcome }) => {
      void queryClient.invalidateQueries({ queryKey: ['shop'] })
      const lines = [
        t('Give {name} the user name {user} and the temporary password. They choose their own password when they first sign in.', { name: user.fullName, user: user.userName }),
        ownPhoneMessage(t, result),
        welcome ? welcomeMessage(t, welcome) : '',
      ].filter(Boolean)
      // The Shop code can be copied straight from the message, to paste into WhatsApp or SMS.
      const code = result.shopCode ? showShopCode(result.shopCode) : null
      Alert.alert(
        t('User added'),
        lines.join('\n\n'),
        code ? [{ text: t('Copy Shop code'), onPress: () => void copyCode(code, t('Copied')) }, { text: t('OK') }] : undefined,
      )
      onSaved(user)
    },
  })

  return (
    <Screen>
      <Card>
        <Title>{t('Profile picture (optional)')}</Title>
        <PhotoPicker userId="" photoId={null} pickedUri={photo} name={fullName} onPicked={setPhoto} />
      </Card>
      <Card>
        <Field label={t('Full name')} value={fullName} onChangeText={setFullName} maxLength={200} />
        <Field label={t('User name')} value={userName} onChangeText={setUserName} autoCapitalize="none" autoCorrect={false} maxLength={50} hint={t('Letters, numbers, dots or dashes. No spaces.')} />
        <Field label={t('Temporary password')} value={password} onChangeText={setPassword} autoCapitalize="none" autoCorrect={false} hint={t('At least {n} characters.', { n: MIN_PASSWORD })} />
        <Field
          label={t('E-mail (optional)')}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          maxLength={254}
          hint={emailCodesReady() ? t('For Forgot password, and a welcome e-mail with the user name. Never the password.') : undefined}
        />
        {ownPhone.ready ? <OwnPhoneToggle on={own} onChange={setOwn} /> : null}
      </Card>
      <Card>
        <Title>{t('Roles')}</Title>
        {roles.data ? <RolePicker roles={roles.data} chosen={chosen} onChange={setChosen} /> : <Loading kind="lines" />}
      </Card>
      <ErrorBox message={save.error ? t(messageOf(save.error)) : null} />
      <Button label={t('Add user')} busy={save.isPending} disabled={!fullName.trim() || !userName.trim() || !password || chosen.size === 0} onPress={() => save.mutate()} />
    </Screen>
  )
}

type OverrideChoice = 'role' | 'grant' | 'deny'

function EditUser({ userId }: { userId: string }) {
  const t = useT()
  const { session, actor } = useActor()
  const queryClient = useQueryClient()
  const user = useQuery({ queryKey: ['shop', 'user', userId], queryFn: () => getUser(actor, userId) })
  const roles = useQuery({ queryKey: ['shop', 'roles'], queryFn: () => listRoles(actor) })
  const manages = session.can({ permission: 'users.manage' })
  const isSelf = actor.user.id === userId

  const done = (next?: UserDetail) => {
    if (next) queryClient.setQueryData(['shop', 'user', userId], next)
    void queryClient.invalidateQueries({ queryKey: ['shop', 'users'] })
    void queryClient.invalidateQueries({ queryKey: ['shop', 'roles'] })
  }
  const waiting = useQuery({ queryKey: ['shop', 'joinPackage', userId], queryFn: () => joinPackageOf(userId) })
  const toggle = useMutation({
    mutationFn: async (active: boolean) => {
      const next = await setUserActive(actor, userId, active)
      // Switched off: their waiting package (if any) must not let them in on a new phone.
      if (!active) await removeJoinPackage(userId)
      return next
    },
    onSuccess: (next) => {
      done(next)
      void queryClient.invalidateQueries({ queryKey: ['shop', 'joinPackage', userId] })
    },
  })
  const unlock = useMutation({ mutationFn: () => unlockUser(actor, userId), onSuccess: () => done() })

  if (user.isPending) return <Loading />
  const u = user.data
  if (!u) return <Screen><ErrorBox message={messageOf(user.error)} /></Screen>

  return (
    <Screen refreshing={user.isRefetching} onRefresh={() => void user.refetch()}>
      <Card>
        {manages || isSelf ? (
          <PhotoPicker
            userId={u.id}
            photoId={u.photoId}
            name={u.fullName}
            save={async (uri) => {
              done(await setUserPhoto(actor, u.id, uri))
              if (isSelf) await session.reload()
            }}
          />
        ) : (
          <Avatar userId={u.id} photoId={u.photoId} name={u.fullName} size={72} />
        )}
        <Title>{u.fullName}</Title>
        <Muted>{u.userName}</Muted>
        <View style={styles.badges}>
          <Badge label={u.isActive ? t('Active') : t('Switched off')} tone={u.isActive ? 'success' : 'neutral'} />
          {u.isLockedOut && <Badge label={t('Locked')} tone="danger" />}
          {u.mustChangePassword && <Badge label={t('Must choose a new password')} tone="warning" />}
        </View>
        <Muted>{u.lastLoginAt ? t('Last signed in {when}', { when: formatDateTime(u.lastLoginAt) }) : t('Never signed in')}</Muted>
      </Card>
      {isSelf && <Notice message={t('This is your own account. Another owner must change your roles, permissions or status.')} />}
      {(manages || isSelf) && <UserEmail key={u.email ?? ''} user={u} onSaved={done} />}
      {waiting.data && u.isActive ? <Notice message={t('Waiting for them to sign in on their own phone (made {when}).', { when: formatDateTime(waiting.data.at) })} /> : null}

      {manages && !isSelf && (
        <Card>
          <Title>{t('Actions')}</Title>
          {u.isLockedOut && <Button label={t('Unlock')} variant="outline" busy={unlock.isPending} onPress={() => unlock.mutate()} />}
          <ResetPassword user={u} />
          <Button label={u.isActive ? t('Switch off') : t('Switch on')} variant={u.isActive ? 'danger' : 'primary'} busy={toggle.isPending} onPress={() => toggle.mutate(!u.isActive)} />
          <ErrorBox message={toggle.error ? t(messageOf(toggle.error)) : unlock.error ? t(messageOf(unlock.error)) : null} />
        </Card>
      )}

      {roles.data && <UserRoles key={u.roles.join(',')} user={u} roles={roles.data} readOnly={!manages || isSelf} onSaved={done} />}
      <UserOverrides key={u.overrides.map((o) => `${o.code}${o.isGranted}`).join(',')} user={u} readOnly={!manages || isSelf} onSaved={done} />
    </Screen>
  )
}

/** The person's e-mail (ADR 0030): for their Forgot password code, and to send the welcome e-mail again. */
function UserEmail({ user, onSaved }: { user: UserDetail; onSaved: (user: UserDetail) => void }) {
  const t = useT()
  const { actor } = useActor()
  const language = useLanguage()
  const [email, setEmail] = useState(user.email ?? '')
  const save = useMutation({ mutationFn: () => setUserEmail(actor, user.id, email.trim() || null), onSuccess: onSaved })
  const welcome = useMutation({
    mutationFn: async () => {
      if (!user.email) throw new Error('Check the e-mail address.')
      // The Shop code goes in only while a sign-in is waiting for them on the helper.
      const shopCode = (await joinPackageOf(user.id)) ? await savedShopCode() : null
      return sendWelcome({ email: user.email, userName: user.userName }, language, shopCode)
    },
  })
  const changed = email.trim().toLowerCase() !== (user.email ?? '')
  return (
    <Card>
      <Title>{t('E-mail')}</Title>
      <Field label={t('E-mail (optional)')} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" maxLength={254} />
      {emailCodesReady() ? <Muted>{t('If they forget their password, a code comes to this e-mail.')}</Muted> : null}
      <ErrorBox message={save.error ? t(messageOf(save.error)) : welcome.error ? t(messageOf(welcome.error)) : null} />
      {welcome.data ? <Notice tone="success" message={t('A welcome e-mail went to {email}.', { email: welcome.data })} /> : null}
      {changed ? <Button label={t('Save e-mail')} busy={save.isPending} onPress={() => save.mutate()} /> : null}
      {!changed && user.email && emailCodesReady() && actor.user.id !== user.id ? (
        <Button label={t('Send welcome e-mail')} variant="outline" busy={welcome.isPending} onPress={() => welcome.mutate()} />
      ) : null}
    </Card>
  )
}

function ResetPassword({ user }: { user: UserDetail }) {
  const t = useT()
  const { actor } = useActor()
  const queryClient = useQueryClient()
  const ownPhone = useOwnPhoneOption()
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [own, setOwn] = useState(false)
  const reset = useMutation({
    mutationFn: async (): Promise<OwnPhoneResult> => {
      await resetUserPassword(actor, user.id, password)
      return ownPhone.ready && own && user.isActive ? await tryJoinPackage(user, password, ownPhone.entry) : {}
    },
    onSuccess: () => {
      setPassword('')
      void queryClient.invalidateQueries({ queryKey: ['shop', 'joinPackage', user.id] })
    },
  })
  if (!open) return <Button label={t('Reset password')} variant="outline" onPress={() => setOpen(true)} />
  const extra = reset.data ? ownPhoneMessage(t, reset.data) : ''
  return (
    <View style={styles.inset}>
      <Field label={t('Temporary password')} value={password} onChangeText={setPassword} autoCapitalize="none" autoCorrect={false} hint={t('Give it to them in person. They must choose a new one at the next sign-in.')} />
      {ownPhone.ready && user.isActive ? <OwnPhoneToggle on={own} onChange={setOwn} /> : null}
      <ErrorBox message={reset.error ? t(messageOf(reset.error)) : null} />
      {reset.isSuccess && <Notice tone="success" message={t('The password is reset.')} />}
      {extra ? <Notice tone={reset.data?.error ? 'warning' : 'success'} message={extra} /> : null}
      {reset.data?.shopCode ? <CodeBox label={t('Shop code')} code={showShopCode(reset.data.shopCode)} /> : null}
      <Button label={t('Set temporary password')} busy={reset.isPending} disabled={password.length < MIN_PASSWORD} onPress={() => reset.mutate()} />
    </View>
  )
}

function UserRoles({ user, roles, readOnly, onSaved }: { user: UserDetail; roles: RoleView[]; readOnly: boolean; onSaved: (user: UserDetail) => void }) {
  const t = useT()
  const { actor } = useActor()
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(user.roles))
  const save = useMutation({ mutationFn: () => setUserRoles(actor, user.id, [...chosen]), onSuccess: onSaved })
  const changed = chosen.size !== user.roles.length || user.roles.some((r) => !chosen.has(r))
  return (
    <Card>
      <Title>{t('Roles')}</Title>
      <RolePicker roles={roles} chosen={chosen} onChange={setChosen} disabled={readOnly} />
      <ErrorBox message={save.error ? t(messageOf(save.error)) : null} />
      {!readOnly && <Button label={t('Save roles')} busy={save.isPending} disabled={!changed || chosen.size === 0} onPress={() => save.mutate()} />}
    </Card>
  )
}

/** Extra permissions for one person, on top of (or taken from) their roles. */
function UserOverrides({ user, readOnly, onSaved }: { user: UserDetail; readOnly: boolean; onSaved: (user: UserDetail) => void }) {
  const t = useT()
  const { actor } = useActor()
  const [open, setOpen] = useState(user.overrides.length > 0)
  const [choices, setChoices] = useState<Record<string, OverrideChoice>>(() => Object.fromEntries(user.overrides.map((o) => [o.code, o.isGranted ? 'grant' : 'deny'])))
  const permissions = useMemo(() => permissionViews(actor.enabledFeatures).filter((p) => p.featureEnabled), [actor.enabledFeatures])
  const overrides: PermissionOverride[] = Object.entries(choices).filter(([, c]) => c !== 'role').map(([code, c]) => ({ code, isGranted: c === 'grant' }))
  const save = useMutation({ mutationFn: () => setUserOverrides(actor, user.id, overrides), onSuccess: onSaved })
  const has = new Set(user.effectivePermissions)

  return (
    <Card>
      <Title>{t('Extra permissions')}</Title>
      <Muted>{t('Most people need only their roles. Here you can allow or block one thing for this person.')}</Muted>
      {!open ? (
        <Button label={t('Show permissions')} variant="outline" onPress={() => setOpen(true)} />
      ) : (
        <>
          {DEPARTMENTS.map((d) => {
            const items = permissions.filter((p) => (p.department ?? 'General') === d.key)
            if (items.length === 0) return null
            return (
              <View key={d.key} style={styles.group}>
                <Text style={styles.groupTitle}>{t(d.label)}</Text>
                {items.map((p) => (
                  <View key={p.code} style={styles.permission}>
                    <Text style={styles.permissionText}>{p.description ? t(p.description) : p.code}</Text>
                    <Muted>{has.has(p.code) ? t('Allowed now') : t('Not allowed now')}</Muted>
                    {!readOnly && (
                      <Segmented
                        options={[
                          { value: 'role', label: t('As roles') },
                          { value: 'grant', label: t('Allow') },
                          { value: 'deny', label: t('Block') },
                        ]}
                        value={choices[p.code] ?? 'role'}
                        onChange={(value) => setChoices((current) => ({ ...current, [p.code]: value }))}
                      />
                    )}
                  </View>
                ))}
              </View>
            )
          })}
          <ErrorBox message={save.error ? t(messageOf(save.error)) : null} />
          {!readOnly && <Button label={t('Save permissions')} busy={save.isPending} onPress={() => save.mutate()} />}
        </>
      )}
    </Card>
  )
}

// ---- Roles ----

export function ShopRolesScreen({ navigation }: RootScreenProps<'ShopRoles'>) {
  const t = useT()
  const { session, actor } = useActor()
  const roles = useQuery({ queryKey: ['shop', 'roles'], queryFn: () => listRoles(actor) })
  if (roles.isPending) return <Loading />
  return (
    <Screen refreshing={roles.isRefetching} onRefresh={() => void roles.refetch()}>
      <Muted>{t('Built-in roles cannot be changed. Copy one to make your own role.')}</Muted>
      {session.can({ permission: 'users.manage' }) && <Button label={t('+ New role')} onPress={() => navigation.navigate('ShopRole')} />}
      <ErrorBox message={roles.error ? messageOf(roles.error) : null} />
      <Card>
        {(roles.data ?? []).map((r) => (
          <ListItem
            key={r.code}
            title={t(r.name)}
            subtitle={t('{n} users', { n: r.userCount ?? 0 })}
            right={r.isSystem ? <Badge label={t('Built-in')} tone="neutral" /> : '›'}
            onPress={() => navigation.navigate('ShopRole', { code: r.code })}
          />
        ))}
      </Card>
    </Screen>
  )
}

export function ShopRoleScreen({ route, navigation }: RootScreenProps<'ShopRole'>) {
  const { actor } = useActor()
  const roles = useQuery({ queryKey: ['shop', 'roles'], queryFn: () => listRoles(actor) })
  if (roles.isPending) return <Loading />
  const code = route.params?.code
  const copyFrom = route.params?.copyFrom
  const role = code ? roles.data?.find((r) => r.code === code) : undefined
  const source = copyFrom ? roles.data?.find((r) => r.code === copyFrom) : undefined
  return <RoleEditor key={`${code ?? ''}:${copyFrom ?? ''}`} role={role ?? null} copy={source ?? null} onDone={() => navigation.goBack()} onCopy={(c) => navigation.replace('ShopRole', { copyFrom: c })} />
}

function RoleEditor({ role, copy, onDone, onCopy }: { role: RoleView | null; copy: RoleView | null; onDone: () => void; onCopy: (code: string) => void }) {
  const t = useT()
  const { session, actor } = useActor()
  const queryClient = useQueryClient()
  const readOnly = !!role?.isSystem || !session.can({ permission: 'users.manage' })
  const [name, setName] = useState(role?.name ?? (copy ? t('Copy of {name}', { name: t(copy.name) }) : ''))
  const [description, setDescription] = useState(role?.description ?? copy?.description ?? '')
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(role?.permissions ?? copy?.permissions ?? []))
  const [showSingle, setShowSingle] = useState(false)
  const usable = useMemo(() => permissionViews(actor.enabledFeatures).filter((p) => p.featureEnabled), [actor.enabledFeatures])
  const groups = DEPARTMENTS.map((d) => ({ ...d, items: usable.filter((p) => (p.department ?? 'General') === d.key) })).filter((g) => g.items.length > 0)

  const finish = async () => {
    await session.reload()
    void queryClient.invalidateQueries({ queryKey: ['shop'] })
    onDone()
  }
  const save = useMutation({
    mutationFn: () => {
      const body = { name, description: description.trim() || null, permissions: [...ticked] }
      return role ? updateRole(actor, role.code, body) : createRole(actor, body)
    },
    onSuccess: finish,
  })
  const remove = useMutation({ mutationFn: () => deleteRole(actor, role!.code), onSuccess: finish })

  const setLevel = (items: PermissionView[], level: Level) =>
    setTicked((current) => {
      const next = new Set(current)
      for (const p of items) next.delete(p.code)
      for (const p of items) if (level === 'full' || (level === 'view' && p.isView)) next.add(p.code)
      return next
    })

  return (
    <Screen>
      {role?.isSystem && <Notice message={t('This is a built-in role. Copy it to make your own role.')} />}
      <Card>
        <Field label={t('Role name')} value={name} onChangeText={setName} editable={!readOnly} maxLength={100} />
        <Field label={t('What is it for? (optional)')} value={description} onChangeText={setDescription} editable={!readOnly} maxLength={300} multiline />
      </Card>
      <Card>
        <Title>{t('What can people with this role do?')}</Title>
        {groups.map((g) => {
          const level = levelOf(g.items, ticked)
          const hasViews = g.items.some((p) => p.isView)
          return (
            <View key={g.key} style={styles.group}>
              <Text style={styles.groupTitle}>{t(g.label)}</Text>
              {level === 'custom' && <Muted>{t('Some single permissions are chosen.')}</Muted>}
              <Segmented
                options={[
                  { value: 'none', label: t('No access') },
                  ...(hasViews ? [{ value: 'view' as const, label: t('View only') }] : []),
                  { value: 'full', label: t('Full access') },
                ]}
                value={level === 'custom' ? ('none' as Level) : level}
                onChange={(value) => !readOnly && setLevel(g.items, value)}
              />
            </View>
          )
        })}
        <Button label={showSingle ? t('Hide single permissions') : t('Choose single permissions')} variant="outline" onPress={() => setShowSingle((s) => !s)} />
        {showSingle &&
          groups.map((g) => (
            <View key={g.key} style={styles.group}>
              <Text style={styles.groupTitle}>{t(g.label)}</Text>
              {g.items.map((p) => (
                <Toggle
                  key={p.code}
                  label={p.description ? t(p.description) : p.code}
                  detail={p.code}
                  on={ticked.has(p.code)}
                  disabled={readOnly}
                  onPress={() =>
                    setTicked((current) => {
                      const next = new Set(current)
                      if (next.has(p.code)) next.delete(p.code)
                      else next.add(p.code)
                      return next
                    })
                  }
                />
              ))}
            </View>
          ))}
      </Card>
      <ErrorBox message={save.error ? t(messageOf(save.error)) : remove.error ? t(messageOf(remove.error)) : null} />
      {!readOnly && <Button label={role ? t('Save role') : t('Create role')} busy={save.isPending} disabled={name.trim().length < 2} onPress={() => save.mutate()} />}
      {role && session.can({ permission: 'users.manage' }) && <Button label={t('Copy this role')} variant="outline" onPress={() => onCopy(role.code)} />}
      {role && !role.isSystem && !readOnly && (
        <Button
          label={t('Delete role')}
          variant="danger"
          busy={remove.isPending}
          onPress={() =>
            Alert.alert(t('Delete this role?'), t('People must have another role first.'), [
              { text: t('Keep'), style: 'cancel' },
              { text: t('Delete'), style: 'destructive', onPress: () => remove.mutate() },
            ])
          }
        />
      )}
      {(role?.permissions.length ?? 0) === 0 && !copy && !role && <Empty message={t('Choose at least one thing this role may do.')} />}
    </Screen>
  )
}

const styles = sheet(() => ({
  flex: { flex: 1 },
  disabled: { opacity: 0.6 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  inset: { gap: space.sm },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  box: { width: 24, height: 24, borderRadius: radius.sm, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  tick: { color: colors.white, fontWeight: '700' },
  toggleLabel: { fontSize: font.body, color: colors.text },
  group: { gap: space.sm, paddingVertical: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  groupTitle: { fontSize: font.body, fontWeight: '700', color: colors.text },
  permission: { gap: 4, paddingVertical: space.xs },
  permissionText: { fontSize: font.small, color: colors.text },
}))
