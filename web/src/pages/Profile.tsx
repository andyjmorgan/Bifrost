import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useOutletContext } from 'react-router-dom'
import { ArrowUpRight, ChevronDown, Fingerprint, Info, KeyRound, Plus, ShieldCheck, Smartphone, UserRound, X } from 'lucide-react'
import { DefinitionList, Definition } from '../components/DefinitionList'
import { Badge } from '../ui/components/badge'
import { Button } from '../ui/components/button'
import { enrollFactor, getConfig, type EnrollmentAction } from '../auth'
import { isSharedCount, type FactorEnrollment } from '../factorEnrollment'
import { cn, initials } from '../lib'
import { useMe } from '../me'
import { keyringEnabled } from '../keyring'
import { keyring, type KeyringMe } from '../api/keyring'

const signInPasskey = {
  types: ['webauthn-passwordless'],
  empty: 'No sign-in passkeys registered.',
  action: 'webauthn-register-passwordless',
  title: 'Sign-in passkey',
  description: 'Sign in directly with your device unlock or security key.',
  button: 'Add sign-in passkey',
  icon: Fingerprint,
  color: 'bg-info/10 text-info',
} as const

const authenticatorApp = {
  types: ['otp'],
  empty: 'No authenticator apps registered.',
  action: 'CONFIGURE_TOTP',
  title: 'Authenticator app',
  description: 'Use a code from your phone.',
  button: 'Add authenticator app',
  icon: Smartphone,
  color: 'bg-accent-subtle text-accent-strong',
} as const

const secondFactorKey = {
  types: ['webauthn', 'webauthn-passwordless'],
  empty: 'No passkeys or security keys registered.',
  action: 'webauthn-register',
  title: 'Passkey or security key',
  description: 'Use your device unlock or a physical security key.',
  button: 'Add passkey or security key',
  icon: Fingerprint,
  color: 'bg-info/10 text-info',
} as const

const securityKey = {
  ...secondFactorKey,
  types: ['webauthn'],
  empty: 'No security keys registered.',
  title: 'Security key',
  description: 'Use a key as a second factor after provider sign-in.',
  button: 'Add second-factor security key',
  icon: KeyRound,
}

function SharedSecurity({ href }: { href: string }) {
  const { status, retry } = useOutletContext<FactorEnrollment>()
  const counts = isSharedCount(status) ? status : undefined
  const empty = counts && counts.authenticatorApps + counts.passkeys === 0
  return (
    <section aria-labelledby="security-title" className="space-y-3">
      <h2 id="security-title" className="text-[22px] font-semibold tracking-tight sm:text-2xl">Two-factor authentication</h2>
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-card p-4">
        <ShieldCheck aria-hidden="true" className="size-6 shrink-0 text-accent-strong" />
        <div className="flex-1 text-sm" aria-live="polite">
          {counts && (empty ? 'No second factor set up' : <>
            <p className="font-semibold">Enabled</p>
            <p className="text-muted-foreground">{counts.authenticatorApps} authenticator {counts.authenticatorApps === 1 ? 'app' : 'apps'} · {counts.passkeys} {counts.passkeys === 1 ? 'passkey' : 'passkeys'}</p>
          </>)}
          {status === 'loading' && 'Checking registered methods…'}
          {status === 'unavailable' && <>Couldn’t load your methods. <Button variant="link" size="sm" onClick={retry}>Retry</Button></>}
        </div>
        <Button asChild size="sm" variant="outline"><a href={href}>{empty ? 'Add' : 'Manage'} <ArrowUpRight aria-hidden="true" /></a></Button>
      </div>
    </section>
  )
}

function ProfileSecurity({ issuer, directPasskeys }: { issuer: string; directPasskeys: boolean }) {
  const availableMethods = directPasskeys ? [signInPasskey, authenticatorApp, securityKey] : [authenticatorApp, secondFactorKey]
  const { status, retry } = useOutletContext<FactorEnrollment>()
  const groups = Array.isArray(status) ? status : undefined
  const count = groups?.reduce((total, group) => total + group.credentials.length, 0)
  const enrollmentAvailable = groups?.some(group => availableMethods.some(method => method.action === group.createAction))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const location = useLocation()
  const navigate = useNavigate()
  const notice: unknown = location.state?.enrollmentNotice

  const manageUrl = issuer.replace(/\/$/, '') + '/account/account-security/signing-in'

  async function addMethod(action: EnrollmentAction) {
    setPending(true)
    setError('')
    try {
      await enrollFactor(action)
    } catch {
      setError('Couldn’t open sign-in settings. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <section aria-labelledby="security-title" className="space-y-4">
      <div>
        <h2 id="security-title" className="text-[22px] leading-tight font-semibold tracking-tight sm:text-2xl">{directPasskeys ? 'Sign-in methods' : 'Two-factor authentication'}</h2>
        <div aria-live="polite" className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
          {count !== undefined && count > 0 && (
            <>
              <ShieldCheck aria-hidden="true" className="size-[18px] text-success" />
              {!directPasskeys && <span className="border-r border-border pr-2 font-medium text-success">Enabled</span>}
              <span>{count} registered {count === 1 ? 'method' : 'methods'}</span>
            </>
          )}
          {count === 0 && (enrollmentAvailable ? 'Not set up' : 'No methods available')}
          {status === 'loading' && 'Checking registered methods…'}
          {status === 'unavailable' && (
            <>
              Couldn’t load your registered methods.
              <Button variant="link" size="sm" onClick={retry}>Retry</Button>
            </>
          )}
        </div>
      </div>
      <div className="divide-y divide-border overflow-hidden rounded-2xl border-border bg-card has-[section]:border">
        {availableMethods.map(({ action, types, title, description, empty, button, icon: Icon, color }) => {
          const matching = groups?.filter(group => types.some(type => type === group.type))
          const credentials = matching?.flatMap(group => group.credentials) ?? []
          const canAdd = matching?.some(group => group.createAction === action)
          if (status === 'unavailable' || (groups && !canAdd && !credentials.length)) return null
          return (
            <section key={action} aria-label={title} className="p-4 sm:px-5">
              <div className="flex items-center gap-3">
                <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl', color)}>
                  <Icon aria-hidden="true" className="size-[22px]" strokeWidth={1.7} />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="font-semibold">{title}</h3>
                  {!credentials.length && <p className="text-sm text-muted-foreground">{groups ? empty : description}</p>}
                </div>
                {credentials.length > 0 && (
                  <Button asChild variant="outline" size="sm">
                    <a href={manageUrl} target="_blank" rel="noopener noreferrer" aria-label={`Manage ${title.toLowerCase()} in Keycloak (opens in a new tab)`}>
                      Manage <ArrowUpRight aria-hidden="true" />
                    </a>
                  </Button>
                )}
                {credentials.length === 0 && canAdd && (
                  <Button variant="outline" size="sm" aria-label={button} disabled={pending} onClick={() => addMethod(action)}>
                    <Plus aria-hidden="true" /> Add
                  </Button>
                )}
              </div>
              {credentials.length > 0 && (
                <ul className="mt-3 divide-y divide-border border-t border-border">
                  {credentials.map(({ id, label, created }, index) => {
                    const name = label || (credentials.length > 1 ? title + ' ' + (index + 1) : title)
                    const added = created ? new Date(created) : null
                    return (
                      <li key={id ?? index} className="min-w-0 py-3 last:pb-0 sm:pl-[3.25rem]">
                        <p className="break-words text-sm font-medium">{name}</p>
                        {added && Number.isFinite(added.getTime()) && (
                          <p className="text-xs text-muted-foreground">Added <time dateTime={added.toISOString()}>{added.toLocaleDateString(undefined, { dateStyle: 'medium' })}</time></p>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          )
        })}
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {status === 'unavailable' && (
        <Button asChild variant="outline" size="sm">
          <a href={manageUrl} target="_blank" rel="noopener noreferrer" aria-label="Manage sign-in methods in Keycloak (opens in a new tab)">
            Manage in Keycloak <ArrowUpRight aria-hidden="true" />
          </a>
        </Button>
      )}
      {typeof notice === 'string' && (
        <div className="flex items-center justify-between gap-3 rounded-lg bg-elevated px-3 py-1.5">
          <p role="status" className="text-sm">{notice}</p>
          <Button size="iconSm" variant="ghost" aria-label="Dismiss message" onClick={() => navigate(location.pathname + location.search, { replace: true, state: null })}>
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

      {cfg?.oidcIssuer && !cfg.devMode && me?.type === 'oidc' && (cfg.accountSecurityUrl
        ? <SharedSecurity href={cfg.accountSecurityUrl} />
        : <ProfileSecurity issuer={cfg.oidcIssuer} directPasskeys={!!cfg.oidcPasskeyScope} />)}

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
          {me?.mfaVerified && <Definition label="Two-factor verification">Verified for this sign-in</Definition>}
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
