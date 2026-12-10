import type { NetHost, NetHostKeyCheck } from '@dominevo/types'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorBox,
  Skeleton,
  useNetHostsCheckHostKey,
  useNetHostsTrustHostKey,
} from '@dominevo/ui-library'
import { ShieldAlert } from 'lucide-react'
import { type JSX, useEffect, useState } from 'react'
import { useT } from '../i18n/index.js'
import { Fingerprint } from './Fingerprint'
import { messageOf, refusalText } from './lib/refusals'

export interface HostKeyDialogProps {
  readonly host: NetHost
  /** The port whose key is asked; absent = the host's SSH port. A pin belongs to one port. */
  readonly port?: number
  readonly open: boolean
  readonly onClose: () => void
  /** The key was confirmed and pinned: the caller retries what it was refused. */
  readonly onTrusted: () => void
  readonly onOpenVault: () => void
}

/**
 * The one place a host key is confirmed (D1156). An unknown key is shown whole
 * and pinned only on the operator's word. A CHANGED key is a hard stop: both
 * fingerprints, no way to continue — only forgetting the pin in the vault.
 */
export function HostKeyDialog({
  host,
  port,
  open,
  onClose,
  onTrusted,
  onOpenVault,
}: HostKeyDialogProps): JSX.Element {
  const { t } = useT()
  const check = useNetHostsCheckHostKey()
  const trust = useNetHostsTrustHostKey()
  const [answer, setAnswer] = useState<NetHostKeyCheck | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const askKey = check.mutateAsync

  useEffect(() => {
    if (!open) return
    let live = true
    setAnswer(null)
    setProblem(null)
    askKey({ hostId: host.id, port })
      .then((next) => {
        if (live) setAnswer(next)
      })
      .catch((error: unknown) => {
        if (live) setProblem(messageOf(error))
      })
    return () => {
      live = false
    }
  }, [open, host.id, port, attempt, askKey])

  const confirm = (sha256: string): void => {
    setProblem(null)
    trust
      .mutateAsync({ hostId: host.id, port, sha256 })
      .then((result) => {
        if (result.kind === 'pinned') onTrusted()
        else setProblem(refusalText(t, result.reason))
      })
      .catch((error: unknown) => setProblem(messageOf(error)))
  }

  const changed = answer?.state === 'changed'
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent width="md" placement="sheet-on-mobile" scroll="body">
        <DialogHeader>
          <DialogTitle>
            {changed ? t('hostKey.changedTitle') : t('hostKey.title', { host: host.label })}
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {answer === null && problem === null ? (
            <div className="space-y-2" aria-busy="true">
              <p className="text-sm text-foreground-muted">{t('hostKey.asking')}</p>
              <Skeleton className="h-16 w-full" />
            </div>
          ) : null}
          {answer?.state === 'unknown' ? (
            <>
              <p className="text-sm text-foreground-muted">
                {t('hostKey.unknownBody', { address: host.address })}
              </p>
              <Fingerprint caption={t('hostKey.presented')} hostKey={answer.presented} />
            </>
          ) : null}
          {answer?.state === 'pinned' ? (
            <>
              <p className="text-sm text-foreground-muted">{t('hostKey.pinnedBody')}</p>
              <Fingerprint caption={t('hostKey.pinned')} hostKey={answer.pinned.hostKey} />
            </>
          ) : null}
          {answer?.state === 'changed' ? (
            <>
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-danger" aria-hidden="true" />
                <p className="text-sm text-foreground">
                  {t('hostKey.changedBody', { address: host.address })}
                </p>
              </div>
              <Fingerprint caption={t('hostKey.pinned')} hostKey={answer.pinned.hostKey} />
              <Fingerprint caption={t('hostKey.presentedNow')} hostKey={answer.presented} danger />
              <p className="text-sm text-foreground-muted">{t('hostKey.changedHint')}</p>
            </>
          ) : null}
          {answer?.state === 'unreachable' ? (
            <ErrorBox
              title={t('hostKey.unreachable')}
              message={answer.detail}
              onRetry={() => setAttempt((n) => n + 1)}
            />
          ) : null}
          {problem !== null ? <ErrorBox message={problem} /> : null}
        </DialogBody>
        <DialogFooter>
          {changed ? (
            <Button variant="secondary" onClick={onOpenVault}>
              {t('hostKey.openKnownHosts')}
            </Button>
          ) : null}
          {answer?.state === 'unknown' ? (
            <>
              <Button variant="ghost" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                disabled={trust.isPending}
                onClick={() => confirm(answer.presented.sha256)}
              >
                {t('hostKey.confirm')}
              </Button>
            </>
          ) : (
            <Button variant={changed ? 'primary' : 'secondary'} onClick={onClose}>
              {t('common.close')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
