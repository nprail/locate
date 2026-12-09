import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { api, webDevice, type Role, type Session } from '../api'
import { Button, Card, ErrorText, Field, useAction } from '../components/ui'
import { useSession } from '../store'
import { useEffect } from 'react'

function Shell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="grid min-h-full place-items-center p-4">
      <div className="w-full max-w-sm space-y-4">
        <div className="text-center">
          <img src="/favicon.svg" className="mx-auto mb-3 size-12" alt="" />
          <h1 className="text-2xl font-semibold">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-stone-600">{subtitle}</p>}
        </div>
        <Card className="space-y-4">{children}</Card>
      </div>
    </div>
  )
}

/** The inputs shared by first-run setup and invite acceptance. */
function AccountFields() {
  return (
    <>
      <Field label="Your name" name="name" required autoComplete="name" />
      <Field label="Username" name="username" required autoComplete="username" hint="Letters, digits, . _ -" />
      <Field
        label="Password"
        name="password"
        type="password"
        required
        minLength={8}
        autoComplete="new-password"
        hint="At least 8 characters"
      />
    </>
  )
}

const formData = (e: FormEvent<HTMLFormElement>) =>
  Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>

export function Setup() {
  const { config, signIn } = useSession()
  const { busy, error, run } = useAction()
  if (config && !config.needs_setup) return <Navigate to="/login" replace />
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = formData(e)
    run(async () => signIn(await api<Session>('POST', '/v1/setup', { ...f, device: webDevice })))
  }
  return (
    <Shell title="Welcome to Hearth Locate" subtitle="Create your household and the first admin account.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Household name" name="household_name" required defaultValue="Home" />
        <AccountFields />
        <ErrorText>{error}</ErrorText>
        <Button disabled={busy} className="w-full">
          Create household
        </Button>
      </form>
    </Shell>
  )
}

export function Login() {
  const { config, user, signIn } = useSession()
  const { busy, error, run } = useAction()
  if (user) return <Navigate to="/" replace />
  if (config?.needs_setup) return <Navigate to="/setup" replace />
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    run(async () => signIn(await api<Session>('POST', '/v1/auth/login', { ...formData(e), device: webDevice })))
  }
  return (
    <Shell title="Sign in">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Username" name="username" required autoComplete="username" />
        <Field label="Password" name="password" type="password" required autoComplete="current-password" />
        <ErrorText>{error}</ErrorText>
        <Button disabled={busy} className="w-full">
          Sign in
        </Button>
      </form>
      <p className="text-center text-xs text-stone-500">Need an account? Ask an admin for an invite link.</p>
    </Shell>
  )
}

export function Join() {
  const { token } = useParams()
  const { signIn } = useSession()
  const navigate = useNavigate()
  const { busy, error, run } = useAction()
  const [invite, setInvite] = useState<{ role: Role; household_name: string } | 'invalid' | null>(null)

  useEffect(() => {
    api<{ role: Role; household_name: string }>('GET', `/v1/invites/${token}`).then(setInvite, () =>
      setInvite('invalid'),
    )
  }, [token])

  if (!invite) return null
  if (invite === 'invalid')
    return (
      <Shell title="Invite not valid" subtitle="This link was already used or has expired.">
        <Link to="/login" className="block text-center text-sm text-hearth-700 underline">
          Go to sign in
        </Link>
      </Shell>
    )
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    run(async () => {
      signIn(await api<Session>('POST', `/v1/invites/${token}/accept`, { ...formData(e), device: webDevice }))
      navigate('/', { replace: true })
    })
  }
  return (
    <Shell
      title={`Join ${invite.household_name}`}
      subtitle={`You're invited as ${invite.role === 'child' ? 'a child member' : `a${invite.role === 'admin' ? 'n' : ''} ${invite.role}`}. To share your location, also install the Hearth Locate app on your phone and sign in with this account.`}
    >
      <form onSubmit={submit} className="space-y-4">
        <AccountFields />
        <ErrorText>{error}</ErrorText>
        <Button disabled={busy} className="w-full">
          Create account
        </Button>
      </form>
    </Shell>
  )
}
