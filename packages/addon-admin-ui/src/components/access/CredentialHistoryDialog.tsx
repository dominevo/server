/**
 * Per-credential use history: the `credential-used` rows of the authentication
 * audit for one credential id (`auth.listAuthAudit({ credentialId })`), newest
 * first. Admin-only on the hub — the table offers the action to admins alone.
 */
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  trpc,
} from '@dominevo/ui-library'
import { Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { describeAuditEvent, type AuthAuditRecord } from '../auth/auth-audit-wording'
import { formatDateTime } from '../auth/session-client'
import type { CredentialRow } from './credential-row'

const HISTORY_LIMIT = 100
const NO_NAMES: ReadonlyMap<string, string> = new Map()

export interface CredentialHistoryDialogProps {
  readonly row: CredentialRow | null
  readonly onClose: () => void
}

export function CredentialHistoryDialog({ row, onClose }: CredentialHistoryDialogProps): ReactNode {
  const { t } = useTranslation()
  return (
    <Dialog open={row !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="lg" placement="sheet-on-mobile" scroll="body">
        <DialogHeader>
          <DialogTitle>
            {t('access.credentialHistory.title', { name: row?.name ?? '' })}
          </DialogTitle>
          <DialogDescription>{t('access.credentialHistory.description')}</DialogDescription>
        </DialogHeader>
        <DialogBody>{row !== null && <HistoryList credentialId={row.id} />}</DialogBody>
      </DialogContent>
    </Dialog>
  )
}

function HistoryList({ credentialId }: { readonly credentialId: string }): ReactNode {
  const { t } = useTranslation()
  const query = trpc.auth.listAuthAudit.useQuery({ credentialId, limit: HISTORY_LIMIT })
  if (query.isLoading) {
    return (
      <div className="flex items-center gap-2 text-xs text-foreground-subtle">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        {t('access.credentialHistory.loading')}
      </div>
    )
  }
  if (query.isError) {
    return (
      <div className="text-caption text-danger">
        {t('access.credentialHistory.loadFailed', { message: query.error.message })}
      </div>
    )
  }
  const records = (query.data ?? []) as readonly AuthAuditRecord[]
  if (records.length === 0) {
    return (
      <div className="text-xs text-foreground-subtle">{t('access.credentialHistory.empty')}</div>
    )
  }
  return (
    <ul
      data-testid="credential-history"
      className="divide-y divide-border rounded-md border border-border"
    >
      {records.map((r) => {
        const wording = describeAuditEvent(r, NO_NAMES)
        return (
          <li key={r.id} className="px-3 py-2 text-xs space-y-0.5">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono text-foreground">{r.ip ?? '—'}</span>
              <span className="ml-auto text-caption text-foreground-subtle">
                {formatDateTime(r.at)}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-3 text-caption text-foreground-subtle">
              {wording.details.map((d) => (
                <span key={d} className="font-mono">
                  {d}
                </span>
              ))}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
