import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Logo } from '../components/Logo'
import { Callout } from '../components/Callout'
import { Button } from '../ui/components/button'
import { completeLogin } from '../auth'

/** /auth/callback: finish the OIDC code exchange, then land on the remembered route. */
export function AuthCallbackPage({ onSignInComplete }: { onSignInComplete: (checkEnrollment: boolean) => void }) {
  const navigate = useNavigate()
  const [error, setError] = useState<string>()
  const exchange = useRef<ReturnType<typeof completeLogin> | null>(null)
  useEffect(() => {
    let cancelled = false
    // The code and PKCE verifier are single-use, including across Strict Mode's effect replay.
    exchange.current ??= completeLogin()
    exchange.current
      .then((result) => {
        if (cancelled || !result) return
        const { to, notice } = result
        // Credential changes return a notice, including when the user cancels.
        onSignInComplete(!notice)
        navigate(to, { replace: true, state: notice ? { enrollmentNotice: notice } : null })
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
    }
  }, [navigate, onSignInComplete])
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background p-4 text-foreground">
      <div className="w-full max-w-sm space-y-6 text-center">
        <div className="flex justify-center">
          <Logo compact imageClassName="size-16" />
        </div>
        {error ? (
          <>
            <Callout tone="danger" className="text-left">
              Sign-in did not complete: {error}
            </Callout>
            <Button variant="outline" onClick={() => navigate('/', { replace: true })}>
              Back to sign in
            </Button>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Completing sign-in…</p>
        )}
      </div>
    </div>
  )
}
