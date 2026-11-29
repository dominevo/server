/**
 * The one table of login sessions, used by My access (the caller's own) and by
 * the admin's per-user Sessions modal on the Users page. It is the common
 * `CredentialTable` (sortable columns, Status / Kind filter chips, row
 * selection with the bulk bar) over `loginSessionRow`; the owner of the data,
 * of the single sign-out and of the bulk sign-out is the caller.
 *
 * The session this browser is using is `current`: it is marked, has no
 * per-row sign-out and can never be selected — ending it is the page's own
 * Sign out.
 */
import { LogOut } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { CredentialTable } from '../access/CredentialTable'
import {
  loginSessionRow,
  type CredentialRow,
  type LoginSessionSource,
} from '../access/credential-row'
import type { BulkRevoke } from '../access/use-bulk-revoke'
import { describeClient, describeMethod } from './session-client'

/** The noun of a session in a bulk bar ("3 sessions"). */
export const SESSION_NOUN = { key: 'access.nouns.session' } as const

const NO_NAMES: ReadonlyMap<string, string> = new Map()

export interface SessionsTableProps {
  readonly sessions: readonly LoginSessionSource[]
  readonly isLoading: boolean
  readonly loadError: string | null
  /** Sign ONE session out (the caller confirms). */
  readonly onSignOut: (row: CredentialRow) => void
  /** The row whose sign-out is in flight. */
  readonly signingOutId: string | null
  /** Any single write in flight — one write at a time. */
  readonly disabled: boolean
  /** The bulk sign-out (typed-count confirmation, then the per-item call). */
  readonly bulk: BulkRevoke
}

export function SessionsTable({
  sessions,
  isLoading,
  loadError,
  onSignOut,
  signingOutId,
  disabled,
  bulk,
}: SessionsTableProps): ReactNode {
  const { t } = useTranslation()
  const rows = useMemo(
    () =>
      sessions.map((s) =>
        loginSessionRow(s, NO_NAMES, {
          client: (raw) => describeClient(raw).label,
          method: describeMethod,
        }),
      ),
    [sessions],
  )
  return (
    <CredentialTable
      rows={rows}
      label={t('common.sessionsLabel')}
      isLoading={isLoading}
      loadError={loadError}
      emptyText={t('auth.sessionsList.empty', 'No active sessions.')}
      hideOwner
      action={{
        label: t('auth.sessionsList.signOut', 'Sign out'),
        icon: LogOut,
        isAvailable: (r) => r.status === 'active',
        onRun: onSignOut,
        busyId: signingOutId,
        disabled: disabled || bulk.busy,
      }}
      bulk={{ revoke: bulk, noun: SESSION_NOUN, isSelectable: (r) => r.status === 'active' }}
    />
  )
}
