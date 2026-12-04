import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ArrowUpRight, ChevronDown, Fingerprint, Info, KeyRound, LoaderCircle, ShieldCheck, Smartphone, UserRound, X } from 'lucide-react'
import { DefinitionList, Definition } from '../components/DefinitionList'
import { Badge } from '../ui/components/badge'
import { Button } from '../ui/components/button'
import { enrollFactor, getConfig, type EnrollmentAction } from '../auth'
import { cn, initials } from '../lib'
import { useMe } from '../me'
import { keyringEnabled } from '../keyring'
import { keyring, type KeyringMe } from '../api/keyring'

const signInPasskey = {
  action: 'webauthn-register-passwordless',
  title: 'Sign-in passkey',
  description: 'Sign in directly with your device unlock or security key.',
  button: 'Add sign-in passkey',
  icon: Fingerprint,
  color: 'bg-info/10 text-info',
} as const

const authenticatorApp = {
  action: 'CONFIGURE_TOTP',
  title: 'Authenticator app',
  description: 'Use a code from your phone.',
  button: 'Add authenticator app',
  icon: Smartphone,
  color: 'bg-accent-subtle text-accent-strong',
} as const

const secondFactorKey = {
  action: 'webauthn-register',
  title: 'Passkey or security key',
  description: 'Use your device unlock or a physical security key.',
  button: 'Add passkey or security key',
  icon: Fingerprint,
  color: 'bg-info/10 text-info',
} as const

const securityKey = {
  ...secondFactorKey,
  title: 'Security key',
  description: 'Use a key as a second factor after provider sign-in.',
  button: 'Add second-factor security key',
  icon: KeyRound,
}

function ProfileSecurity({ verified, issuer, directPasskeys }: { verified: boolean; issuer: string; directPasskeys: boolean }) {
  const availableMethods = directPasskeys ? [signInPasskey, authenticatorApp, securityKey] : [authenticatorApp, secondFactorKey]
  const [pending, setPending] = useState<EnrollmentAction>()
  const [error, setError] = useState<EnrollmentAction>()
  const location = useLocation()
  const navigate = useNavigate()
  const notice: unknown = location.state?.enrollmentNotice

  async function enroll(action: EnrollmentAction) {
    setPending(action)
    setError(undefined)
    try {
      await enrollFactor(action)
    } catch {
      setError(action)
    } finally {
      setPending(undefined)
    }
  }

  return (
    <section aria-labelledby="security-title" className="space-y-5">
      <div>
        <h2 id="security-title" className="text-[22px] leading-tight font-semibold tracking-tight sm:text-2xl">{directPasskeys ? 'Sign-in methods' : 'Two-factor authentication'}</h2>
        {verified ? (
          <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
            <ShieldCheck aria-hidden="true" className="size-[17px] shrink-0 text-success" />
            Verified for this sign-in
          </p>
        ) : !directPasskeys && (
          <p className="mt-2 text-sm leading-6 text-muted-foreground">Add a second factor to your sign-in.</p>
        )}
      </div>
      <div className="divide-y divide-border rounded-2xl border border-border bg-card">
        {availableMethods.map(({ action, title, description, button, icon: Icon, color }) => (
          <button
            key={action}
            type="button"
            aria-label={button}
            aria-describedby={action + '-description'}
            aria-busy={pending === action}
            disabled={!!pending}
            onClick={() => enroll(action)}
            className="group flex w-full cursor-pointer items-center gap-3.5 p-4 text-left first:rounded-t-2xl last:rounded-b-2xl hover:bg-elevated focus-visible:relative focus-visible:z-10 disabled:cursor-wait sm:gap-4 sm:px-5 sm:py-5"
          >
            <span className={cn('grid size-11 shrink-0 place-items-center rounded-xl', color)}>
              <Icon aria-hidden="true" className="size-[23px]" strokeWidth={1.7} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold">{title}</span>
              <span id={action + '-description'} className="mt-0.5 block text-sm leading-5 text-muted-foreground">{description}</span>
              {error === action && <span role="alert" className="mt-1 block text-sm text-danger">Setup couldn’t open. Select this method to retry.</span>}
            </span>
            {pending === action
              ? <LoaderCircle aria-label="Opening setup" className="size-4 shrink-0 text-accent motion-safe:animate-spin" />
              : <span aria-hidden="true" className="flex shrink-0 items-center gap-1 text-sm font-medium text-accent-strong group-hover:text-foreground">
                  Add <ArrowUpRight className="size-4" />
                </span>}
          </button>
        ))}
      </div>
      <a className="inline-flex items-center gap-1 text-sm font-medium text-accent-strong hover:underline" href={issuer.replace(/\/$/, '') + '/account/account-security/signing-in'}>
        Manage sign-in methods <ArrowUpRight aria-hidden="true" className="size-4" />
      </a>
      {typeof notice === 'string' && (
        <div className="flex items-center justify-between gap-3 rounded-lg bg-elevated px-3 py-1.5">
          <p role="status" className="text-sm">{notice}</p>
          <Button size="iconSm" variant="ghost" aria-label="Dismiss setup message" onClick={() => navigate(location.pathname + location.search, { replace: true, state: null })}>
            <X />
          </Button>
        </div>
      )}
    </section>
  )
}

export function ProfilePage() {
  const { me } = useMe()
  const cfg = getConfig()
  const [keyringMe, setKeyringMe] = useState<KeyringMe>()
  useEffect(() => {
    if (!keyringEnabled()) return
    keyring
      .me()
      .then(setKeyringMe)
      .catch(() => setKeyringMe(undefined))
  }, [])

  return (
    <div className="mx-auto max-w-[46rem] space-y-8 pb-8 sm:space-y-10 sm:pt-4">
      <header className="border-b border-border pb-6 sm:pb-8">
        <h1 className="text-[32px] leading-tight font-semibold tracking-tight sm:text-4xl">Profile</h1>
        {me && (
          <div className="mt-4 flex min-w-0 items-center gap-3">
            <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-elevated text-sm font-semibold text-foreground">
              {me.name || me.email ? initials(me.name, me.email) : <UserRound className="size-5" />}
            </span>
            <div className="min-w-0 break-words">
              <p className="text-base font-medium">{me.name || me.email || me.subject}</p>
              {me.name && me.email && <p className="text-sm text-muted-foreground">{me.email}</p>}
            </div>
          </div>
        )}
      </header>

      {cfg?.oidcIssuer && !cfg.devMode && <ProfileSecurity issuer={cfg.oidcIssuer} directPasskeys={!!cfg.oidcPasskeyScope} verified={me?.mfaVerified === true} />}

      <details open={cfg?.devMode || undefined} className="group/details border-t border-border">
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-sm py-4 text-sm font-medium hover:text-accent-strong [&::-webkit-details-marker]:hidden">
          <Info aria-hidden="true" className="size-[18px] text-muted-foreground" />
          Session details
          <ChevronDown aria-hidden="true" className="ml-auto size-4 text-muted-foreground group-open/details:rotate-180" />
        </summary>
        <DefinitionList>
          <Definition label="Subject" mono>{me?.subject || '—'}</Definition>
          <Definition label="User ID" mono>{me?.userId || '—'}</Definition>
          <Definition label="Session type">{me?.type || '—'}</Definition>
          <Definition label="Scopes">
            <div className="flex flex-wrap gap-1">
              {me?.scopes?.length ? me.scopes.map((s) => <Badge key={s} mono variant="accent">{s}</Badge>) : '—'}
            </div>
          </Definition>
          <Definition label="Gateway" mono>
            {cfg ? `${cfg.publicBaseUrl} · v${cfg.version}${cfg.devMode ? ' · dev mode' : ''}` : '—'}
          </Definition>
          {keyringMe && (
            <>
              <Definition label="Keyring user" mono>{keyringMe.userId || '—'}</Definition>
              <Definition label="Keyring tenant" mono>{keyringMe.tenantId || 'default'}</Definition>
            </>
          )}
        </DefinitionList>
      </details>
    </div>
  )
}
