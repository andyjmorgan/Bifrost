import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { getConfig } from '../auth'
import { isSharedCount, type FactorEnrollment } from '../factorEnrollment'
import { Button } from '../ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/components/dialog'

export function MfaEnrollmentReminder({ status, onDismiss }: Pick<FactorEnrollment, 'status'> & { onDismiss: () => void }) {
  const navigate = useNavigate()
  const open = isSharedCount(status) ? status.authenticatorApps + status.passkeys === 0 : Array.isArray(status) && status.every(group => !group.credentials.length) &&
    status.some(group => group.createAction && (group.type !== 'webauthn-passwordless' || getConfig()?.oidcPasskeyScope))
  useEffect(() => {
    if (status !== 'loading' && !open) onDismiss()
  }, [status, open, onDismiss])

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
