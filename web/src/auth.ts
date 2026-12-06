import { ErrorResponse, UserManager, WebStorageStateStore, type User } from 'oidc-client-ts'
import type { ConfigDTO } from './api/types'

// Auth bootstrap. GET /api/v1/config is unauthenticated and decides the mode:
//  - devMode: no login at all, requests carry no Authorization header.
//  - otherwise: Keycloak OIDC Authorization Code + PKCE via oidc-client-ts, tokens in
//    sessionStorage, bearer on every /api/v1 call.
// "/" is the sign-in screen when there is no session and the app when there is. We remember the
// route the visitor wanted and return there after the IdP round-trip through /auth/callback.

let config: ConfigDTO | null = null
let mgr: UserManager | null = null
let current: User | null = null

const RETURN_TO_KEY = 'mcpgw.returnTo'
const CALLBACK_RETRY_KEY = 'mcpgw.callbackRetry'
const CALLBACK_RETRY_STATE = 'resume-sign-in'
export const DEFAULT_ROUTE = '/start'

const listeners = new Set<() => void>()
function notify() {
  listeners.forEach((l) => l())
}

export function subscribeAuth(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export function getConfig(): ConfigDTO | null {
  return config
}

export function isDevMode(): boolean {
  return !!config?.devMode
}

export async function initAuth(): Promise<void> {
  const res = await fetch('/api/v1/config', { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`config: ${res.status} ${res.statusText}`)
  config = (await res.json()) as ConfigDTO
  if (config.devMode) return
  if (!config.oidcIssuer || !config.oidcClientId) throw new Error('config: OIDC issuer or client id missing')

  mgr = new UserManager({
    authority: config.oidcIssuer,
    client_id: config.oidcClientId,
    redirect_uri: `${window.location.origin}/auth/callback`,
    post_logout_redirect_uri: `${window.location.origin}/`,
    response_type: 'code',
    scope: 'openid profile email',
    acr_values: config.oidcRequiredAcr,
    automaticSilentRenew: true,
    loadUserInfo: false,
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
    stateStore: new WebStorageStateStore({ store: window.sessionStorage }),
  })
  mgr.events.addUserLoaded((u) => {
    current = u
    notify()
  })
  mgr.events.addUserUnloaded(() => {
    current = null
    notify()
  })
  mgr.events.addSilentRenewError(() => {
    current = null
    notify()
  })

  // The callback route completes the sign-in; everywhere else we just read the stored user.
  if (window.location.pathname !== '/auth/callback') {
    current = await mgr.getUser()
  }
}

/** True when auth is off (dev) or there is a live session. */
export function isAuthed(): boolean {
  if (!config) return false
  if (config.devMode) return true
  return !!current && !current.expired
}

/**
 * Remember where an unauthenticated visitor was headed (e.g. /servers/<id>) so the sign-in
 * round-trip lands back there even if the router state is lost on a reload of "/".
 */
export function rememberReturnTo(path: string): void {
  if (!path.startsWith('/') || path.startsWith('/auth') || path === '/') return
  try {
    sessionStorage.setItem(RETURN_TO_KEY, path)
  } catch {
    // storage unavailable: the router state still carries it for this navigation
  }
}

type LoginMethod = { provider: string } | { passkeyScope: string }

export function login(returnTo: string | undefined, method: LoginMethod): void {
  if (!mgr) {
    window.location.assign(returnTo && returnTo.startsWith('/') ? returnTo : DEFAULT_ROUTE)
    return
  }
  // An explicit returnTo wins; otherwise keep whatever a 401 bounce stored, else the default.
  const safe = returnTo && returnTo.startsWith('/') && !returnTo.startsWith('/auth') && returnTo !== '/' ? returnTo : undefined
  try {
    sessionStorage.removeItem(CALLBACK_RETRY_KEY)
    if (safe) sessionStorage.setItem(RETURN_TO_KEY, safe)
    else if (!sessionStorage.getItem(RETURN_TO_KEY)) sessionStorage.setItem(RETURN_TO_KEY, DEFAULT_ROUTE)
  } catch {
    // storage unavailable: we land on the default route
  }
  if ('passkeyScope' in method) {
    void mgr.signinRedirect({ scope: `${mgr.settings.scope} ${method.passkeyScope}`, prompt: 'login' })
  } else {
    void mgr.signinRedirect({ extraQueryParams: { kc_idp_hint: method.provider } })
  }
}

export type EnrollmentAction = 'CONFIGURE_TOTP' | 'webauthn-register' | 'webauthn-register-passwordless'

export async function enrollFactor(action: EnrollmentAction, provider?: string): Promise<void> {
  if (!mgr) throw new Error('Sign in before setting up two-factor authentication.')
  await mgr.signinRedirect({
    state: action,
    prompt: provider ? 'login' : undefined,
    extraQueryParams: provider ? { kc_action: action, kc_idp_hint: provider } : { kc_action: action },
  })
}

/** The OIDC transaction state identifies the credential action. The returned status is only a UI notice. */
export async function completeLogin(): Promise<{ to: string; notice?: string } | void> {
  if (!mgr) return { to: DEFAULT_ROUTE }
  const params = new URLSearchParams(window.location.search)
  try {
    current = await mgr.signinRedirectCallback()
  } catch (error) {
    // An email can return to a tab that never held the original PKCE verifier.
    // Ask the issuer for a fresh code bound to this tab and its current SSO session.
    const missingState = error instanceof Error &&
      (error.message === 'No matching state found in storage' || error.message === 'No state in response')
    const needsInteraction = error instanceof ErrorResponse && error.state === CALLBACK_RETRY_STATE &&
      ['login_required', 'interaction_required', 'consent_required', 'account_selection_required'].includes(error.error ?? '')
    if (!missingState && !needsInteraction) throw error

    window.history.replaceState(window.history.state, '', window.location.pathname)
    if (missingState && params.get('code') && !params.has('error') && !sessionStorage.getItem(CALLBACK_RETRY_KEY)) {
      sessionStorage.setItem(CALLBACK_RETRY_KEY, '1')
      await mgr.signinRedirect({ prompt: 'none', state: CALLBACK_RETRY_STATE, redirectMethod: 'replace' })
      return
    }
    window.location.replace('/')
    return
  }
  sessionStorage.removeItem(CALLBACK_RETRY_KEY)
  notify()
  let to = DEFAULT_ROUTE
  try {
    to = sessionStorage.getItem(RETURN_TO_KEY) || DEFAULT_ROUTE
    sessionStorage.removeItem(RETURN_TO_KEY)
  } catch {
    // ignore
  }
  const action = current.state
  const status = params.get('kc_action_status')
  if (action === 'delete_credential') {
    if (status === 'success') return { to: '/profile', notice: 'Sign-in method removed.' }
    if (status === 'cancelled') return { to: '/profile', notice: 'Removal cancelled.' }
    return { to: '/profile', notice: 'Removal could not be confirmed. Check your registered methods.' }
  }
  if (action !== 'CONFIGURE_TOTP' && action !== 'webauthn-register' && action !== 'webauthn-register-passwordless') return { to }
  const method = {
    CONFIGURE_TOTP: 'Authenticator app',
    'webauthn-register': 'Passkey or security key',
    'webauthn-register-passwordless': 'Sign-in passkey',
  }[action]
  if (status === 'cancelled') return { to: '/profile', notice: method + ' setup cancelled.' }
  if (status === 'success') return { to: '/profile', notice: method + ' setup completed.' }
  return { to: '/profile', notice: 'The provider did not confirm setup. You can try again.' }
}

export async function getAccessToken(): Promise<string> {
  if (!mgr) return ''
  let u = await mgr.getUser()
  if (!u || u.expired) {
    try {
      u = await mgr.signinSilent()
      current = u
    } catch {
      u = null
    }
  }
  return u?.access_token ?? ''
}

/** Drop the local session and return to the sign-in screen (no IdP round-trip). */
export async function clearSession(): Promise<void> {
  current = null
  try {
    await mgr?.removeUser()
  } catch {
    // ignore
  }
  notify()
}

let signingOut = false
/** A 401 from the API: forget the session and go back to "/", remembering where we were. */
export function signOutOn401(mfaRequired = false): void {
  if (signingOut) return
  signingOut = true
  try {
    sessionStorage.setItem(RETURN_TO_KEY, window.location.pathname + window.location.search)
  } catch {
    // ignore
  }
  void clearSession().finally(() => {
    window.location.assign(mfaRequired ? '/?mfa=required' : '/')
  })
}

export function logout(): void {
  if (mgr) {
    void mgr.signoutRedirect().catch(() => clearSession().then(() => window.location.assign('/')))
  } else {
    window.location.assign('/')
  }
}

export function profile() {
  return current?.profile
}
