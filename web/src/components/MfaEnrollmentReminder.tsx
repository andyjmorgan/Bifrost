import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getAccessToken, getConfig } from '../auth'
import { Button } from '../ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/components/dialog'

const factorTypes = new Set(['otp', 'webauthn', 'webauthn-passwordless'])

interface CredentialGroup {
  type: string
  userCredentialMetadatas?: unknown[]
}

async function needsSecondFactor(signal: AbortSignal): Promise<boolean> {
  const issuer = getConfig()?.oidcIssuer
  if (!issuer) return false
  const token = await getAccessToken()
  if (!token || signal.aborted) return false
  const response = await fetch(issuer.replace(/\/$/, '') + '/account/credentials', {
    headers: { Accept: 'application/json', Authorization: 'Bearer ' + token },
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal,
  })
  if (!response.ok) return false
  const groups: CredentialGroup[] = await response.json()
  if (!Array.isArray(groups)) return false
  const factors = groups.filter(group => factorTypes.has(group.type))
  return factors.length > 0 && factors.every(group =>
    Array.isArray(group.userCredentialMetadatas) && group.userCredentialMetadatas.length === 0)
}

export function MfaEnrollmentReminder({ onDismiss }: { onDismiss: () => void }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    needsSecondFactor(controller.signal)
      .then(missing => { if (!controller.signal.aborted) setOpen(missing) })
      .catch(() => { /* An unavailable account service leaves elective sign-in uninterrupted. */ })
    return () => controller.abort()
  }, [])

  if (!open) return null
  return (
    <Dialog open onOpenChange={next => { if (!next) onDismiss() }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add a second factor?</DialogTitle>
          <DialogDescription className="mt-2 text-sm leading-6">
            Protect your Bifrost account with a passkey or a code from an authenticator app.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="border-t-0">
          <Button variant="ghost" onClick={onDismiss}>Not now</Button>
          <Button variant="primary" onClick={() => { onDismiss(); navigate('/profile#security-title') }}>
            Set up two-factor
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
