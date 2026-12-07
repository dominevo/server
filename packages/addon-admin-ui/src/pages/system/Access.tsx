/**
 * Identity → Tokens & sessions — every credential the hub honours, one kind at
 * a time (D819).
 *
 * Kind picker is the same pills strip as Notification Center → Rules
 * (`Tabs appearance="pills"` + `?integration=<kind>`), not the IntegrationHub
 * group rows (Sessions / Tokens / Identity).
 *
 * Every body is the same `CredentialTable`. Bulk revoke exists only where the
 * hub has an audited bulk call and only as selection → typed count → exact ids.
 *
 * Credential create dialogs use `useItemFormUrl` with kind-specific keys
 * (`ACCESS_CREATE_URL_KEYS`) so they never collide with Users' `?new=1`.
 */
import { Button, PageHeaderActions, Tabs, TabsList, TabsTrigger } from '@dominevo/ui-library'
import {
  Fingerprint,
  KeyRound,
  Link2,
  MonitorSmartphone,
  ScrollText,
  type LucideIcon,
} from 'lucide-react'
import { useMemo, useState, type ReactElement } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { ExternalIdentitiesSection } from '../../components/access/ExternalIdentitiesSection'
import { LinkedAppsSection } from '../../components/access/LinkedAppsSection'
import { LoginSessionsSection } from '../../components/access/LoginSessionsSection'
import { TokensSection } from '../../components/access/TokensSection'
import { AuthAuditSection } from '../../components/auth/AuthAuditSection'
import { useIntegrationSelection } from '../../hooks/useIntegrationSelection'
import { selectIntegrationParams } from '../../lib/integration-hub-url'
import { useTranslation } from 'react-i18next'
import i18n from '../../i18n/index'

/** Re-export for Identity tab `ownedParams` (clear create keys on leave). */
export { ACCESS_CREATE_URL_KEYS } from '../../components/access/access-create-url'

/** The `?integration=` value of each kind. */
export const ACCESS_KINDS = {
  loginSessions: 'login-sessions',
  linkedApps: 'linked-apps',
  tokens: 'tokens',
  externalIdentities: 'external-identities',
  audit: 'auth-audit',
} as const

interface AccessKind {
  readonly id: string
  readonly label: string
  readonly icon: LucideIcon
  readonly render: (opts: {
    readonly createRequested: boolean
    readonly onCreateConsumed: () => void
  }) => ReactElement
}

function buildKinds(): readonly AccessKind[] {
  return [
    {
      id: ACCESS_KINDS.loginSessions,
      label: i18n.t('system.access.loginSessions', 'Login sessions'),
      icon: MonitorSmartphone,
      render: () => <LoginSessionsSection />,
    },
    {
      id: ACCESS_KINDS.linkedApps,
      label: i18n.t('system.access.linkedApps', 'Linked apps'),
      icon: Link2,
      render: () => <LinkedAppsSection />,
    },
    {
      id: ACCESS_KINDS.tokens,
      label: i18n.t('system.access.tokens', 'Tokens'),
      icon: KeyRound,
      render: ({ createRequested, onCreateConsumed }) => (
        <TokensSection
          headerOwnsCreate
          createRequested={createRequested}
          onCreateConsumed={onCreateConsumed}
        />
      ),
    },
    {
      id: ACCESS_KINDS.externalIdentities,
      label: i18n.t('system.access.signInLinks', 'Sign-in links'),
      icon: Fingerprint,
      render: () => <ExternalIdentitiesSection />,
    },
    {
      id: ACCESS_KINDS.audit,
      label: i18n.t('system.access.audit', 'Audit'),
      icon: ScrollText,
      render: () => <AuthAuditSection />,
    },
  ]
}

/**
 * The kind a plain visit opens. It is the one with an add action (New token),
 * so the header shows it without the operator having to pick a pill first.
 * The selected kind is resolved here once; the header action and the body both
 * read it.
 */
const DEFAULT_KIND = ACCESS_KINDS.tokens

export function AccessPage(): ReactElement {
  const { t } = useTranslation()
  const kinds = useMemo(() => buildKinds(), [])
  const ids = useMemo(
    () => [DEFAULT_KIND, ...kinds.map((k) => k.id).filter((id) => id !== DEFAULT_KIND)],
    [kinds],
  )
  const [createRequested, setCreateRequested] = useState(false)

  const selection = useIntegrationSelection({
    ids,
    answered: true,
  })
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  const selected =
    kinds.find((k) => k.id === selection.selectedId) ?? kinds.find((k) => k.id === DEFAULT_KIND)
  const activeId = selected?.id ?? ACCESS_KINDS.loginSessions

  const setKind = (next: string): void => {
    navigate(`?${selectIntegrationParams(searchParams, next, null, null).toString()}`)
  }

  return (
    <div className="flex flex-col gap-3" data-testid="access-page">
      <Tabs appearance="pills" value={activeId} onValueChange={setKind}>
        <TabsList aria-label={t('system.access.credentialKinds', 'Credential kinds')}>
          {kinds.map((kind) => (
            <TabsTrigger key={kind.id} value={kind.id} data-testid={`access-kind-${kind.id}`}>
              <kind.icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {kind.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {selected?.id === ACCESS_KINDS.tokens && (
        <PageHeaderActions>
          <Button
            size="sm"
            type="button"
            data-testid="access-new-token"
            onClick={() => setCreateRequested(true)}
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden />
            {t('system.access.newToken', 'New token')}
          </Button>
        </PageHeaderActions>
      )}

      {selected !== undefined ? (
        <div
          key={selected.id}
          role="region"
          aria-label={selected.label}
          data-testid="access-kind-body"
        >
          {selected.render({
            createRequested: createRequested && selected.id === ACCESS_KINDS.tokens,
            onCreateConsumed: () => setCreateRequested(false),
          })}
        </div>
      ) : null}
    </div>
  )
}
