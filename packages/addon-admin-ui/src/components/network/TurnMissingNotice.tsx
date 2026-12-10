/**
 * Warning on the Network page: no TURN server is configured, so a remote live view (cellular,
 * another network) may never start. Warning only — nothing here changes behaviour.
 */
import {
  Button,
  ErrorBox,
  useCapabilityPresence,
  useTurnProviderGetTurnServers,
} from '@dominevo/ui-library'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { integrationHubHref } from '../../lib/integration-hub-url'
import { shouldWarnNoTurn } from './turn-warning-state'

const TURN_QUERY_STALE_MS = 5 * 60 * 1000

export interface TurnMissingNoticeProps {
  /** Show the button to the TURN Servers tab; off on that tab itself. */
  readonly withLink?: boolean
}

export function TurnMissingNotice({
  withLink = true,
}: TurnMissingNoticeProps): ReactElement | null {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const presence = useCapabilityPresence('turn-provider')
  const servers = useTurnProviderGetTurnServers(undefined, {
    enabled: presence === 'present',
    // The call may mint fresh short-lived credentials: do not repeat it on tab switches.
    staleTime: TURN_QUERY_STALE_MS,
    refetchOnWindowFocus: false,
  })
  if (!shouldWarnNoTurn(presence, servers)) return null
  return (
    <div data-testid="turn-missing-notice">
      <ErrorBox
        variant="warning"
        title={t('system.turnMissing.title', 'No TURN server configured')}
        message={t(
          'system.turnMissing.message',
          'Remote live view may fail outside your home network (mobile data, an office network). Add a TURN server so those connections can start.',
        )}
        action={
          withLink ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate(integrationHubHref('turn'))}
            >
              {t('system.turnMissing.configure', 'Configure TURN')}
            </Button>
          ) : undefined
        }
      />
    </div>
  )
}
