import { useMutation } from '@tanstack/react-query'
import { type FormEvent, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, Input, PasswordInput } from '@/components/ui/form'
import { errorMessage } from '@/lib/api'
import { auth } from '@/lib/auth'
import { AuthLayout } from './AuthLayout'

const resendSeconds = 60

/**
 * Forgot password, in two steps: the user name or e-mail, then the 6-digit code from the e-mail and a new password.
 * The server answers the first step the same way for every name, so the page never says whether an account exists.
 */
export function ForgotPasswordPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [login, setLogin] = useState(() => {
    const typed = (location.state as { userName?: unknown } | null)?.userName
    return typeof typed === 'string' ? typed : ''
  })
  const [step, setStep] = useState<'ask' | 'code'>('ask')
  const [wait, setWait] = useState(0)
  const [mismatch, setMismatch] = useState(false)

  useEffect(() => {
    if (wait <= 0) return
    const timer = setTimeout(() => setWait((s) => s - 1), 1000)
    return () => clearTimeout(timer)
  }, [wait])

  const ask = useMutation({
    mutationFn: (name: string) => auth.forgotPassword(name),
    onSuccess: () => {
      setStep('code')
      setWait(resendSeconds)
    },
  })
  const reset = useMutation({
    mutationFn: (body: { code: string; newPassword: string }) => auth.resetPassword({ login, ...body }),
    onSuccess: () => navigate('/login', { replace: true, state: { userName: login, passwordReset: true } }),
  })

  const onAsk = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const name = login.trim()
    if (name) ask.mutate(name)
  }

  const onReset = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const newPassword = String(form.get('newPassword') ?? '')
    if (newPassword !== form.get('confirm')) {
      setMismatch(true)
      return
    }
    setMismatch(false)
    reset.mutate({ code: String(form.get('code') ?? '').replace(/\D/g, ''), newPassword })
  }

  const footer = (
    <Link to="/login" className="font-medium text-primary hover:underline">
      Back to sign in
    </Link>
  )

  if (step === 'ask')
    return (
      <AuthLayout title="Forgot password" description="Type your user name or e-mail. We will send a code to choose a new password." footer={footer}>
        <form onSubmit={onAsk} className="space-y-4" noValidate>
          {ask.error && <Alert variant="error">{errorMessage(ask.error)}</Alert>}
          <Field label="User name or e-mail">
            {(props) => <Input {...props} name="login" autoComplete="username" required autoFocus value={login} onChange={(e) => setLogin(e.target.value)} />}
          </Field>
          <Button type="submit" className="w-full" disabled={ask.isPending || !login.trim()}>
            {ask.isPending ? 'Sending…' : 'Send code'}
          </Button>
        </form>
      </AuthLayout>
    )

  return (
    <AuthLayout title="Choose a new password" description={<>For <strong>{login}</strong></>} footer={footer}>
      <form onSubmit={onReset} className="space-y-4" noValidate>
        <Alert variant="info">
          If this account has an e-mail address, we sent it a 6-digit code. It works for 15 minutes. Look in the spam folder too. No e-mail? Your
          Owner was told that you need a new password; ask them.
        </Alert>
        {reset.error && <Alert variant="error">{errorMessage(reset.error)}</Alert>}
        <Field label="Code from the e-mail">
          {(props) => <Input {...props} name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required autoFocus />}
        </Field>
        <Field label="New password" hint="At least 10 characters, with a lowercase letter and a digit.">
          {(props) => <PasswordInput {...props} name="newPassword" required minLength={10} autoComplete="new-password" />}
        </Field>
        <Field label="Confirm new password" error={mismatch ? 'The passwords do not match.' : undefined}>
          {(props) => <PasswordInput {...props} name="confirm" required autoComplete="new-password" />}
        </Field>
        <Button type="submit" className="w-full" disabled={reset.isPending}>
          {reset.isPending ? 'Saving…' : 'Save new password'}
        </Button>
        <Button type="button" variant="ghost" className="w-full" disabled={wait > 0 || ask.isPending} onClick={() => ask.mutate(login.trim())}>
          {wait > 0 ? `Send the code again in ${wait} s` : 'Send the code again'}
        </Button>
      </form>
    </AuthLayout>
  )
}
