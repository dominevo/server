/**
 * Active sessions — My access. The caller's own login sessions
 * (`auth.listOwnSessions`) in the common sessions table, each signed out on
 * its own (`auth.revokeOwnSession`), several at once (select rows → the same
 * per-session call, once per row, after a typed-count confirmation), or all at
 * once.
 *
 * The current session is never selectable. "Sign out everywhere" is
 * `auth.logout({ everywhere: true })`: it ends EVERY session of the user, this
 * browser's included, so it confirms saying so and then forgets the session
 * here through the auth context's `logout()`.
 */
import { useState } from 'react'
import { Loader2, LogOut, MonitorSmartphone } from 'lucide-react'
import { trpc, useConfirm, Button } from '@dominevo/ui-library'

import { useAuth } from '../../contexts/auth-context'
import { AccessSection, pickNotice } from '../access/AccessSection'
import type { CredentialRow, LoginSessionSource } from '../access/credential-row'
import { useEachBulkRevoke } from '../access/use-bulk-revoke'
import { SESSION_NOUN, SessionsTable } from './SessionsTable'
import { useTranslation } from 'react-i18next'
import i18n from '../../i18n/index'

function errorMessage(err: { message: string }): string {
  return err.message.length > 0 ? err.message : i18n.t('auth.authAuditSection.requestFailed')
}

export function MySessionsSection() {
  const { t } = useTranslation()
  const { logout } = useAuth()
  const confirm = useConfirm()
  const utils = trpc.useUtils()
  const query = trpc.auth.listOwnSessions.useQuery()
  const [error, setError] = useState<string | null>(null)
  const refresh = (): void => void utils.auth.listOwnSessions.invalidate()

  const revoke = trpc.auth.revokeOwnSession.useMutation({
    onSuccess: refresh,
    onError: (err: { message: string }) => setError(`Sign out failed: ${errorMessage(err)}`),
  })
  // The bulk loop reports its own outcome, so it has no per-call error notice.
  const revokeEach = trpc.auth.revokeOwnSession.useMutation()
  const bulk = useEachBulkRevoke(SESSION_NOUN, (id) => revokeEach.mutateAsync({ id }), refresh)
  const everywhere = trpc.auth.logout.useMutation({
    onSuccess: () => logout(),
    onError: (err: { message: string }) => setError(`Sign out failed: ${errorMessage(err)}`),
  })

  const handleRevoke = async (row: CredentialRow): Promise<void> => {
    const ok = await confirm({
      title: t('auth.mySessionsSection.signOutThisSession', 'Sign out this session'),
      message: t(
        'auth.mySessionsSection.willHaveToSignIn',
        '{{label}} will have to sign in again.',
        { label: row.name },
      ),
      confirmLabel: t('auth.mySessionsSection.signOut', 'Sign out'),
      variant: 'danger',
    })
    if (!ok) return
    setError(null)
    revoke.mutate({ id: row.id })
  }

  const handleEverywhere = async (): Promise<void> => {
    const ok = await confirm({
      title: t('auth.mySessionsSection.signOutEverywhere', 'Sign out everywhere'),
      message: t(
        'auth.mySessionsSection.everySessionOfYourAccount',
        'Every session of your account ends, this browser included: you will be signed out here too and every device has to sign in again.',
      ),
      confirmLabel: t('auth.mySessionsSection.signOutEverywhere', 'Sign out everywhere'),
      variant: 'danger',
    })
    if (!ok) return
    setError(null)
    everywhere.mutate({ everywhere: true })
  }

  return (
    <AccessSection
      id="my-sessions"
      title={t('auth.mySessionsSection.activeSessions', 'Active sessions')}
      icon={MonitorSmartphone}
      description={t(
        'auth.mySessionsSection.theBrowsersAndAppsSigned',
        'The browsers and apps signed in to your account. Signing one out ends it at once; select several to sign them out together. This browser is never included.',
      )}
      notice={pickNotice(error, bulk.outcome)}
      onDismissNotice={() => {
        setError(null)
        bulk.dismiss()
      }}
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={() => void handleEverywhere()}
          disabled={everywhere.isPending}
        >
          {everywhere.isPending ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <LogOut className="h-3 w-3" />
          )}
          {t('auth.mySessionsSection.signOutEverywhere', 'Sign out everywhere')}
        </Button>
      }
    >
      <SessionsTable
        sessions={(query.data ?? []) as readonly LoginSessionSource[]}
        isLoading={query.isLoading}
        loadError={
          query.isError ? (query.error?.message ?? t('auth.authAuditSection.requestFailed')) : null
        }
        onSignOut={(r) => void handleRevoke(r)}
        signingOutId={revoke.isPending ? (revoke.variables?.id ?? null) : null}
        disabled={revoke.isPending}
        bulk={bulk}
      />
    </AccessSection>
  )
}
