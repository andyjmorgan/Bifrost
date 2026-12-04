import { useEffect, useReducer, useState } from 'react'
import { getAccessToken, getConfig } from './auth'

type FactorType = 'otp' | 'webauthn' | 'webauthn-passwordless'

export interface RegisteredFactor {
  id?: string
  label?: string
  created?: number
  removable: boolean
}

interface FactorGroup {
  type: FactorType
  createAction?: string
  credentials: RegisteredFactor[]
}

type EnrollmentStatus = 'loading' | 'unavailable' | FactorGroup[]
export interface FactorEnrollment {
  status: EnrollmentStatus
  retry: () => void
}

interface AccountCredentialGroup {
  type: string
  createAction?: string
  removeable?: boolean // Spelled this way in Keycloak's account API.
  userCredentialMetadatas?: { credential?: { id?: string; userLabel?: string; createdDate?: number } }[]
}

async function readFactors(signal: AbortSignal): Promise<FactorGroup[]> {
  const issuer = getConfig()?.oidcIssuer
  const token = await getAccessToken()
  if (!issuer || !token) throw new Error('Sign-in methods unavailable')
  const response = await fetch(issuer.replace(/\/$/, '') + '/account/credentials', {
    headers: { Accept: 'application/json', Authorization: 'Bearer ' + token },
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal,
  })
  if (!response.ok) throw new Error('Sign-in methods unavailable')
  const raw: AccountCredentialGroup[] = await response.json()
  if (!Array.isArray(raw)) throw new Error('Missing credential groups')
  const groups: FactorGroup[] = []
  for (const { type, createAction, removeable, userCredentialMetadatas } of raw) {
    if (typeof type !== 'string') throw new Error('Missing credential type')
    if (type !== 'otp' && type !== 'webauthn' && type !== 'webauthn-passwordless') continue
    if (!Array.isArray(userCredentialMetadatas)) throw new Error('Missing credential metadata')
    const credentials = userCredentialMetadatas.map(({ credential }) => {
      if (!credential) throw new Error('Missing credential metadata')
      return {
        id: credential.id,
        label: credential.userLabel?.trim(),
        created: credential.createdDate,
        removable: removeable === true && !!credential.id,
      }
    })
    groups.push({ type, createAction, credentials })
  }
  return groups
}

// The signed-in shell shares one read between Profile and the post-login reminder.
export function useFactorEnrollment(subject: string | undefined, profileOpen: boolean): FactorEnrollment {
  const [status, setStatus] = useState<EnrollmentStatus>('loading')
  const [attempt, retry] = useReducer(n => n + 1, 0)
  useEffect(() => {
    setStatus('loading')
    if (!subject) return
    let controller: AbortController
    function refresh() {
      controller?.abort()
      controller = new AbortController()
      const { signal } = controller
      readFactors(signal)
        .then(groups => { if (!signal.aborted) setStatus(groups) })
        .catch(() => { if (!signal.aborted) setStatus('unavailable') })
    }
    refresh()
    // Account management may return via the browser's back/forward cache or another tab.
    function onShow(event: PageTransitionEvent) { if (event.persisted) refresh() }
    function onVisibility() { if (document.visibilityState === 'visible') refresh() }
    if (profileOpen) {
      window.addEventListener('pageshow', onShow)
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      controller.abort()
      window.removeEventListener('pageshow', onShow)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [subject, profileOpen, attempt])
  return { status, retry }
}
