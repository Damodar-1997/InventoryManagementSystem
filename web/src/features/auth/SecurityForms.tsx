import type { TokenResponse, TwoFactorSetup } from '@ims/shared'
import { useMutation } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/form'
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
      <Field label="Current password">{(props) => <Input {...props} name="currentPassword" type="password" required autoComplete="current-password" />}</Field>
      <Field label="New password" hint="At least 10 characters, with a lowercase letter and a digit.">
        {(props) => <Input {...props} name="newPassword" type="password" required minLength={10} autoComplete="new-password" />}
      </Field>
      <Field label="Confirm new password" error={mismatch ? 'The passwords do not match.' : undefined}>
        {(props) => <Input {...props} name="confirm" type="password" required autoComplete="new-password" />}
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
