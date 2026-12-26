import { useMutation } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/form'
import { errorCode, errorMessage } from '@/lib/api'
import { auth, returnPath } from '@/lib/auth'
import { AuthLayout } from './AuthLayout'

export function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [needsCode, setNeedsCode] = useState(false)

  const login = useMutation({
    mutationFn: (input: { userName: string; password: string; code?: string }) => auth.login(input.userName, input.password, input.code),
    onSuccess: (tokens) => navigate(tokens.requires ? '/setup' : returnPath(location.state), { replace: true }),
    onError: (error) => {
      const code = errorCode(error)
      if (code === 'two_factor_required' || code === 'invalid_two_factor_code') setNeedsCode(true)
    },
  })

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    login.mutate({
      userName: String(form.get('userName') ?? '').trim(),
      password: String(form.get('password') ?? ''),
      code: needsCode ? String(form.get('code') ?? '').replace(/\s/g, '') : undefined,
    })
  }

  // "Enter the code" is a step, not a failure: show it as guidance.
  const promptOnly = errorCode(login.error) === 'two_factor_required'

  return (
    <AuthLayout
      title="Sign in"
      description="Use the user name and password your administrator gave you."
      footer={
        <>
          New business? <Link to="/register" className="font-medium text-primary hover:underline">Register</Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {login.error && <Alert variant={promptOnly ? 'info' : 'error'}>{errorMessage(login.error)}</Alert>}
        <Field label="User name">{(props) => <Input {...props} name="userName" autoComplete="username" required autoFocus />}</Field>
        <Field label="Password">{(props) => <Input {...props} name="password" type="password" autoComplete="current-password" required />}</Field>
        {needsCode && (
          <Field label="Authenticator code" hint="The 6-digit code from your authenticator app.">
            {(props) => <Input {...props} name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} required autoFocus />}
          </Field>
        )}
        <Button type="submit" className="w-full" disabled={login.isPending}>
          {login.isPending ? 'Signing in…' : 'Sign in'}
        </Button>
        <p className="text-xs text-muted-foreground">Forgot your password? Ask your business administrator to reset it.</p>
      </form>
    </AuthLayout>
  )
}
