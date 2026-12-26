import type { RegisterTenantRequest, RegistrationResult } from '@ims/shared'
import { useMutation } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Link } from 'react-router'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/form'
import { text } from '@/lib/formData'
import { api, errorMessage } from '@/lib/api'
import { AuthLayout } from './AuthLayout'

export function RegisterPage() {
  const [mismatch, setMismatch] = useState(false)
  const register = useMutation({
    mutationFn: (body: RegisterTenantRequest) => api.send<RegistrationResult>('POST', '/api/v1/registration', body),
  })

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const password = String(form.get('password') ?? '')
    if (password !== form.get('confirm')) {
      setMismatch(true)
      return
    }
    setMismatch(false)
    register.mutate({
      businessName: text(form, 'businessName') ?? '',
      legalName: text(form, 'legalName'),
      tenantCode: (text(form, 'tenantCode') ?? '').toUpperCase(),
      admin: {
        fullName: text(form, 'fullName') ?? '',
        userName: text(form, 'userName') ?? '',
        email: text(form, 'email'),
        phone: text(form, 'phone'),
        password,
      },
    })
  }

  if (register.data) {
    const pending = register.data.status.toLowerCase() === 'pending'
    return (
      <AuthLayout title="Registration received">
        <Alert variant="success">
          {pending
            ? `${register.data.tenantCode} is registered and waiting for approval. You can sign in once it is approved.`
            : `${register.data.tenantCode} is ready. You can sign in now.`}
        </Alert>
        <Link to="/login" className="font-medium text-primary hover:underline">
          Go to sign in
        </Link>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      title="Register your business"
      description="You become the administrator of the new business account."
      footer={
        <>
          Already registered? <Link to="/login" className="font-medium text-primary hover:underline">Sign in</Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        {register.error && <Alert variant="error">{errorMessage(register.error)}</Alert>}
        <Field label="Business name">{(props) => <Input {...props} name="businessName" required autoFocus />}</Field>
        <Field label="Legal name" hint="As registered, if different from the business name.">
          {(props) => <Input {...props} name="legalName" />}
        </Field>
        <Field label="Business code" hint="3–30 letters, digits or hyphens, starting with a letter, e.g. SHARMA-STORES. It cannot be changed later.">
          {(props) => <Input {...props} name="tenantCode" required minLength={3} maxLength={30} pattern="[A-Za-z][A-Za-z0-9\-]{2,29}" className="uppercase" />}
        </Field>
        <hr />
        <Field label="Your full name">{(props) => <Input {...props} name="fullName" required autoComplete="name" />}</Field>
        <Field label="User name" hint="Letters, digits and - . _ @ +">
          {(props) => <Input {...props} name="userName" required autoComplete="username" />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email">{(props) => <Input {...props} name="email" type="email" autoComplete="email" />}</Field>
          <Field label="Mobile">{(props) => <Input {...props} name="phone" type="tel" autoComplete="tel" />}</Field>
        </div>
        <Field label="Password" hint="At least 10 characters, with a lowercase letter and a digit.">
          {(props) => <Input {...props} name="password" type="password" required minLength={10} autoComplete="new-password" />}
        </Field>
        <Field label="Confirm password" error={mismatch ? 'The passwords do not match.' : undefined}>
          {(props) => <Input {...props} name="confirm" type="password" required autoComplete="new-password" />}
        </Field>
        <Button type="submit" className="w-full" disabled={register.isPending}>
          {register.isPending ? 'Registering…' : 'Register'}
        </Button>
      </form>
    </AuthLayout>
  )
}
