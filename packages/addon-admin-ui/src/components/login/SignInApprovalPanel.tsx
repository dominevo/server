import { Button, CopyButton, QrCode } from '@dominevo/ui-library'
import { Loader2 } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { getSystem } from '../../lib/backend'
import { createPkcePair, type PkcePair } from '../../lib/signin-approval-pkce'

/**
 * Cross-device sign-in approval (planning#895). The passkey cannot run on this
 * address, so the person approves on the hub's PUBLIC origin: a QR code and a
 * link carrying only a one-shot token, plus a match code to compare. This
 * screen polls and, once approved, redeems the code with the PKCE verifier that
 * never left it.
 */

const POLL_INTERVAL_MS = 3_000
const QR_SIZE_PX = 160

export interface SignInApprovalSession {
  readonly refreshToken?: string
  readonly expiresAt?: number
}

export interface SignInApprovalPanelProps {
  readonly challengeToken: string
  readonly onComplete: (token: string, session?: SignInApprovalSession) => void | Promise<void>
  /** The browser cannot do PKCE: fall back to the plain hint. */
  readonly onUnsupported: () => void
}

interface Started {
  readonly token: string
  readonly approvalUrl: string
  readonly matchCode: string
  readonly expiresAt: number
}

type Phase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'starting' }
  | { readonly kind: 'waiting'; readonly started: Started }
  | { readonly kind: 'ended'; readonly reason: 'refused' | 'expired' | 'failed' }

export function SignInApprovalPanel({
  challengeToken,
  onComplete,
  onUnsupported,
}: SignInApprovalPanelProps): ReactNode {
  const { t } = useTranslation()
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const pkce = useRef<PkcePair | null>(null)

  const start = async (): Promise<void> => {
    setPhase({ kind: 'starting' })
    try {
      const pair = await createPkcePair()
      if (pair === null) {
        onUnsupported()
        return
      }
      pkce.current = pair
      const started = await getSystem().trpcClient.auth.startSignInApproval.mutate({
        challengeToken,
        codeChallenge: pair.challenge,
      })
      setPhase({ kind: 'waiting', started })
    } catch {
      setPhase({ kind: 'ended', reason: 'failed' })
    }
  }

  const waitingFor = phase.kind === 'waiting' ? phase.started : null
  useEffect(() => {
    if (waitingFor === null) return undefined
    let stopped = false
    const tick = async (): Promise<void> => {
      const pair = pkce.current
      if (stopped || pair === null) return
      if (Date.now() > waitingFor.expiresAt) {
        setPhase({ kind: 'ended', reason: 'expired' })
        return
      }
      try {
        const polled = await getSystem().trpcClient.auth.pollSignInApproval.mutate({
          token: waitingFor.token,
          codeChallenge: pair.challenge,
        })
        if (stopped) return
        if (polled.state === 'pending') return
        if (polled.state === 'approved') {
          stopped = true
          const session = await getSystem().trpcClient.auth.redeemHandoffCode.mutate({
            code: polled.code,
            codeVerifier: pair.verifier,
            refreshable: true,
          })
          await onComplete(session.token, {
            ...(session.refreshToken !== undefined ? { refreshToken: session.refreshToken } : {}),
            ...(session.expiresAt !== undefined ? { expiresAt: session.expiresAt } : {}),
          })
          return
        }
        stopped = true
        setPhase({ kind: 'ended', reason: polled.state })
      } catch {
        // A failed poll is retried on the next tick, until the request expires.
      }
    }
    const timer = setInterval(() => void tick(), POLL_INTERVAL_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [waitingFor, onComplete])

  if (phase.kind === 'waiting') {
    const { started } = phase
    return (
      <div className="space-y-3" data-testid="signin-approval-waiting">
        <p className="text-xs text-foreground-subtle">
          {t(
            'login.approval.scan',
            'Scan this code with a phone, or open the link on any device. Type the match code shown here, then approve with your passkey there.',
          )}
        </p>
        <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
          <QrCode
            value={started.approvalUrl}
            size={QR_SIZE_PX}
            alt={t('login.approval.qrAlt', 'Sign-in approval QR code')}
          />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="text-caption text-foreground-subtle">
              {t(
                'login.approval.matchCode',
                'Match code - the approver types it on the other device',
              )}
            </div>
            <div
              className="text-2xl font-semibold tracking-widest tabular-nums text-foreground"
              data-testid="signin-approval-match"
            >
              {started.matchCode}
            </div>
            <CopyButton
              value={started.approvalUrl}
              label={t('login.approval.copyLink', 'Copy link')}
              srLabel={t('login.approval.copyLink', 'Copy link')}
            />
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-foreground-subtle">
          <Loader2 className="h-3 w-3 animate-spin" />
          {t('login.approval.waiting', 'Waiting for approval...')}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-2" data-testid="signin-approval-idle">
      <p className="text-xs text-foreground-subtle">
        {t(
          'login.approval.intro',
          "Your passkey can't run on this address. Approve this sign-in from another device, on the hub's public address.",
        )}
      </p>
      {phase.kind === 'ended' && (
        <p className="text-xs text-danger" role="alert">
          {phase.reason === 'refused'
            ? t('login.approval.refused', 'The sign-in was refused on the other device.')
            : phase.reason === 'expired'
              ? t('login.approval.expired', 'The request expired.')
              : t('login.approval.failed', 'Could not start the approval. Try again.')}
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={phase.kind === 'starting'}
        onClick={() => void start()}
      >
        {phase.kind === 'ended'
          ? t('login.approval.retry', 'Try again')
          : t('login.approval.start', 'Approve from another device')}
      </Button>
    </div>
  )
}
