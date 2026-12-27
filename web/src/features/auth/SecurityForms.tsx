import type { BackupCodeList, TokenResponse, TwoFactorSetup } from '@ims/shared'
import { useMutation } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, Input, PasswordInput } from '@/components/ui/form'
import { api, errorMessage } from '@/lib/api'
import { auth } from '@/lib/auth'
import { groupKey } from '@/lib/format'

/**
 * Change password (POST /auth/change-password). The server answers with fresh tokens and ends the user's other
 * sessions, so this tab stays signed in.
 */
export function ChangePasswordForm({
  onDone,
  submitLabel = 'Change password',
  showSuccess = !onDone,
}: {
  onDone?: (tokens: TokenResponse) => void
  submitLabel?: string
  showSuccess?: boolean
}) {
  const [mismatch, setMismatch] = useState(false)
  const change = useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string }) =>
      api.send<TokenResponse>('POST', '/api/v1/auth/change-password', { ...body, clientType: 'web' }),
    onSuccess: (tokens) => {
      auth.apply(tokens)
      onDone?.(tokens)
    },
  })

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const element = event.currentTarget
    const form = new FormData(element)
    const newPassword = String(form.get('newPassword') ?? '')
    if (newPassword !== form.get('confirm')) {
      setMismatch(true)
      return
    }
    setMismatch(false)
    change.mutate({ currentPassword: String(form.get('currentPassword') ?? ''), newPassword }, { onSuccess: () => element.reset() })
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {change.error && <Alert variant="error">{errorMessage(change.error)}</Alert>}
      {change.isSuccess && showSuccess && <Alert variant="success">Password changed. Your other sessions were signed out.</Alert>}
      <Field label="Current password">{(props) => <PasswordInput {...props} name="currentPassword" required autoComplete="current-password" />}</Field>
      <Field label="New password" hint="At least 10 characters, with a lowercase letter and a digit.">
        {(props) => <PasswordInput {...props} name="newPassword" required minLength={10} autoComplete="new-password" />}
      </Field>
      <Field label="Confirm new password" error={mismatch ? 'The passwords do not match.' : undefined}>
        {(props) => <PasswordInput {...props} name="confirm" required autoComplete="new-password" />}
      </Field>
      <Button type="submit" disabled={change.isPending}>
        {change.isPending ? 'Saving…' : submitLabel}
      </Button>
    </form>
  )
}

/** Two-factor enrolment: get a secret, add it to an authenticator app, confirm with the first code. */
export function TwoFactorSetupForm({ onDone }: { onDone?: (tokens: TokenResponse) => void }) {
  const setup = useMutation({ mutationFn: () => api.send<TwoFactorSetup>('POST', '/api/v1/auth/two-factor/setup') })
  const enable = useMutation({
    mutationFn: (code: string) => api.send<TokenResponse>('POST', '/api/v1/auth/two-factor/enable', { code, clientType: 'web' }),
    onSuccess: (tokens) => {
      auth.apply(tokens)
      onDone?.(tokens)
    },
  })

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    enable.mutate(String(new FormData(event.currentTarget).get('code') ?? '').replace(/\s/g, ''))
  }

  if (!setup.data) {
    return (
      <div className="space-y-3">
        {setup.error && <Alert variant="error">{errorMessage(setup.error)}</Alert>}
        <p className="text-sm text-muted-foreground">
          You need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or Aegis.
        </p>
        <Button onClick={() => setup.mutate()} disabled={setup.isPending}>
          {setup.isPending ? 'Preparing…' : 'Set up two-factor sign-in'}
        </Button>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {enable.error && <Alert variant="error">{errorMessage(enable.error)}</Alert>}
      {enable.isSuccess && !onDone && <Alert variant="success">Two-factor sign-in is on.</Alert>}
      <ol className="list-decimal space-y-2 pl-5 text-sm">
        <li>In your authenticator app, add an account and choose to enter a setup key.</li>
        <li>
          Enter this key (time-based):
          <code className="mt-1 block rounded-md bg-muted px-3 py-2 font-mono text-base tracking-wider break-all" aria-label="Setup key">
            {groupKey(setup.data.sharedKey)}
          </code>
          <span className="text-xs text-muted-foreground">
            On a phone, you can <a className="text-primary underline" href={setup.data.authenticatorUri}>open it in your authenticator app</a>.
          </span>
        </li>
        <li>Type the 6-digit code the app shows.</li>
      </ol>
      <Field label="Authenticator code">
        {(props) => <Input {...props} name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} required autoFocus />}
      </Field>
      <Button type="submit" disabled={enable.isPending}>
        {enable.isPending ? 'Checking…' : 'Turn on two-factor sign-in'}
      </Button>
    </form>
  )
}

/** The password again, then something that could hand the account to someone else (new backup codes, a new phone). */
function PasswordStep({ label, pending, error, onSubmit }: { label: string; pending: boolean; error: unknown; onSubmit: (password: string) => void }) {
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit(String(new FormData(event.currentTarget).get('password') ?? ''))
      }}
    >
      {!!error && <Alert variant="error">{errorMessage(error)}</Alert>}
      <Field label="Your password" hint="Asked again to keep your account safe.">
        {(props) => <PasswordInput {...props} name="password" required autoComplete="current-password" autoFocus />}
      </Field>
      <Button type="submit" disabled={pending}>
        {pending ? 'Checking…' : label}
      </Button>
    </form>
  )
}

/**
 * Makes 10 new one-time backup codes (the old ones stop working) and shows them this once, with copy, download and
 * print. A backup code signs in instead of the authenticator code when the phone is lost.
 */
export function BackupCodesForm({ userName, onDone }: { userName: string; onDone?: () => void }) {
  const create = useMutation({
    mutationFn: (password: string) => api.send<BackupCodeList>('POST', '/api/v1/auth/two-factor/backup-codes', { password }),
  })
  const [copied, setCopied] = useState(false)

  if (!create.data) {
    return <PasswordStep label="Make new backup codes" pending={create.isPending} error={create.error} onSubmit={(password) => create.mutate(password)} />
  }

  const codes = create.data.codes
  const text = `Backup codes for ${userName}\nEach code works only once. Keep them somewhere safe.\n\n${codes.join('\n')}\n`
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'backup-codes.txt'
    link.click()
    URL.revokeObjectURL(url)
  }
  const print = () => {
    const page = window.open('', '_blank', 'width=420,height=600')
    if (!page) return
    const pre = page.document.createElement('pre')
    pre.textContent = text
    pre.style.font = '16px monospace'
    page.document.body.append(pre)
    page.print()
  }

  return (
    <div className="space-y-3">
      <Alert variant="info">
        Save these codes now: they are shown only this once. Each one signs you in one time if your phone is lost. Your old codes no longer work.
      </Alert>
      <ul aria-label="Backup codes" className="grid grid-cols-2 gap-2 rounded-md bg-muted p-3 font-mono text-base tracking-wider">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => setCopied(true))
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button variant="outline" onClick={download}>
          Download
        </Button>
        <Button variant="outline" onClick={print}>
          Print
        </Button>
        <Button onClick={onDone}>I have saved them</Button>
      </div>
    </div>
  )
}

/**
 * Moves two-factor to a new phone: password, then the new phone's key, then a code from it. The old phone keeps
 * working until that code is confirmed; after it, the old phone's codes stop and every other device is signed out.
 */
export function MoveAuthenticatorForm({ onDone }: { onDone?: () => void }) {
  const start = useMutation({ mutationFn: (password: string) => api.send<TwoFactorSetup>('POST', '/api/v1/auth/two-factor/move', { password }) })
  const finish = useMutation({
    mutationFn: (code: string) => api.send<TokenResponse>('POST', '/api/v1/auth/two-factor/move/finish', { code, clientType: 'web' }),
    onSuccess: (tokens) => {
      auth.apply(tokens)
      onDone?.()
    },
  })

  if (!start.data) {
    return <PasswordStep label="Continue" pending={start.isPending} error={start.error} onSubmit={(password) => start.mutate(password)} />
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        finish.mutate(String(new FormData(event.currentTarget).get('code') ?? '').replace(/\s/g, ''))
      }}
    >
      {finish.error && <Alert variant="error">{errorMessage(finish.error)}</Alert>}
      <ol className="list-decimal space-y-2 pl-5 text-sm">
        <li>On the new phone, install an authenticator app and add an account with a setup key.</li>
        <li>
          Enter this key (time-based):
          <code className="mt-1 block rounded-md bg-muted px-3 py-2 font-mono text-base tracking-wider break-all" aria-label="New setup key">
            {groupKey(start.data.sharedKey)}
          </code>
          <span className="text-xs text-muted-foreground">
            On that phone, you can <a className="text-primary underline" href={start.data.authenticatorUri}>open it in the authenticator app</a>.
          </span>
        </li>
        <li>Type the 6-digit code the new phone shows, within 15 minutes.</li>
      </ol>
      <Field label="Code from the new phone">
        {(props) => <Input {...props} name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} required autoFocus />}
      </Field>
      <Button type="submit" disabled={finish.isPending}>
        {finish.isPending ? 'Checking…' : 'Finish the move'}
      </Button>
    </form>
  )
}

/**
 * Turns two-factor off. The password and a current code
 * (from the phone, or a backup code) prove it is the account's owner. The key and backup codes are deleted.
 */
export function DisableTwoFactorForm({ onDone, onCancel, platform = false }: { onDone: () => void; onCancel: () => void; platform?: boolean }) {
  const [useBackup, setUseBackup] = useState(false)
  const disable = useMutation({
    mutationFn: (body: { password: string; code: string | null; backupCode: string | null }) => api.send('POST', '/api/v1/auth/two-factor/disable', body),
    onSuccess: onDone,
  })

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    disable.mutate({
      password: String(form.get('password') ?? ''),
      code: useBackup ? null : String(form.get('code') ?? '').replace(/\s/g, ''),
      backupCode: useBackup ? String(form.get('backupCode') ?? '').trim() : null,
    })
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <Alert variant={platform ? 'error' : 'info'}>
        {platform
          ? 'Your account can open every business. Without the code, anyone who learns your password can sign in as you. Your backup codes will stop working.'
          : 'Turning it off makes your account easier to break into. Your backup codes will stop working.'}
      </Alert>
      {disable.error && <Alert variant="error">{errorMessage(disable.error)}</Alert>}
      <Field label="Your password">{(props) => <PasswordInput {...props} name="password" required autoComplete="current-password" autoFocus />}</Field>
      {useBackup ? (
        <Field label="Backup code">{(props) => <Input {...props} name="backupCode" autoComplete="off" autoCapitalize="characters" maxLength={20} required />}</Field>
      ) : (
        <Field label="Authenticator code">{(props) => <Input {...props} name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} required />}</Field>
      )}
      <button type="button" className="text-sm font-medium text-primary hover:underline" onClick={() => setUseBackup((value) => !value)}>
        {useBackup ? 'Use the authenticator code instead' : 'Lost your phone? Use a backup code'}
      </button>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={disable.isPending}>
          {disable.isPending ? 'Turning off…' : 'Turn off two-factor sign-in'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
