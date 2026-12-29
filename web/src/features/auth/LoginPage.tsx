import { useMutation } from '@tanstack/react-query'
import { LockKeyhole, LogIn, UserRound } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox, Field, Input, PasswordInput } from '@/components/ui/form'
import { errorCode, errorMessage } from '@/lib/api'
import { auth, returnPath } from '@/lib/auth'
import { rememberMe } from '@/lib/remember'
import { useT } from '@/lib/i18n'
import { AuthLayout } from './AuthLayout'

export function LoginPage() {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const [needsCode, setNeedsCode] = useState(false)
  // Lost phone: a one-time backup code instead of the authenticator code.
  const [useBackup, setUseBackup] = useState(false)
  const [userName, setUserName] = useState(() => {
    const typed = (location.state as { userName?: unknown } | null)?.userName
    return typeof typed === 'string' ? typed : ''
  })
  const passwordReset = (location.state as { passwordReset?: unknown } | null)?.passwordReset === true

  const login = useMutation({
    mutationFn: (input: { userName: string; password: string; code?: string; backupCode?: string; remember: boolean }) =>
      auth.login(input.userName, input.password, input.code, input.backupCode, input.remember),
    onSuccess: (tokens) => navigate(tokens.requires ? '/setup' : returnPath(location.state), { replace: true }),
    onError: (error) => {
      const code = errorCode(error)
      if (code === 'two_factor_required' || code === 'invalid_two_factor_code' || code === 'invalid_backup_code') setNeedsCode(true)
    },
  })

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    login.mutate({
      userName: String(form.get('userName') ?? '').trim(),
      password: String(form.get('password') ?? ''),
      code: needsCode && !useBackup ? String(form.get('code') ?? '').replace(/\s/g, '') : undefined,
      backupCode: needsCode && useBackup ? String(form.get('backupCode') ?? '').trim() : undefined,
      remember: form.get('remember') === 'on',
    })
  }

  // "Enter the code" is a step, not a failure: show it as guidance.
  const promptOnly = errorCode(login.error) === 'two_factor_required'

  return (
    <AuthLayout
      title={t('Sign in')}
      description={t('Use the user name and password your administrator gave you.')}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {passwordReset && !login.error && <Alert variant="success">{t('Your password is changed. Sign in with your new password.')}</Alert>}
        {login.error && <Alert variant={promptOnly ? 'info' : 'error'}>{errorMessage(login.error)}</Alert>}
        <Field label={t('User name')} icon={<UserRound className="size-4 text-muted-foreground" aria-hidden />}>
          {(props) => <Input {...props} name="userName" autoComplete="username" required autoFocus={!userName} value={userName} onChange={(e) => setUserName(e.target.value)} className="h-11 bg-muted" />}
        </Field>
        <Field label={t('Password')} icon={<LockKeyhole className="size-4 text-muted-foreground" aria-hidden />}>
          {(props) => <PasswordInput {...props} name="password" autoComplete="current-password" required autoFocus={!!userName} className="h-11 bg-muted" />}
        </Field>
        <div className="flex items-center justify-between gap-3">
          <Checkbox name="remember" defaultChecked={rememberMe()} label={t('Remember me')} />
          <Link to="/forgot-password" state={{ userName: userName.trim() }} className="text-sm font-medium text-primary hover:underline">
            {t('Forgot password?')}
          </Link>
        </div>
        {needsCode && !useBackup && (
          <Field label={t('Authenticator code')} hint={t('The 6-digit code from your authenticator app.')}>
            {(props) => <Input {...props} name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} required autoFocus />}
          </Field>
        )}
        {needsCode && useBackup && (
          <Field label={t('Backup code')} hint={t('One of the codes you saved, like ABCDE-23456. Each code works only once.')}>
            {(props) => <Input {...props} name="backupCode" autoComplete="off" autoCapitalize="characters" maxLength={20} required autoFocus />}
          </Field>
        )}
        {needsCode && (
          <button type="button" className="text-sm font-medium text-primary hover:underline" onClick={() => setUseBackup((value) => !value)}>
            {useBackup ? t('Use the authenticator code instead') : t('Lost your phone? Use a backup code')}
          </button>
        )}
        <Button type="submit" className="h-11 w-full text-base" disabled={login.isPending}>
          <LogIn className="size-5" aria-hidden />
          {login.isPending ? t('Signing in…') : t('Sign in')}
        </Button>
        <p className="text-center text-xs text-muted-foreground">{t('Not your own computer? Untick Remember me: closing the browser then signs you out.')}</p>
      </form>
    </AuthLayout>
  )
}
