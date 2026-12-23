/**
 * The hub's anonymous id at the push relay, for an administrator to read and copy: the relay's
 * own list names hubs only by this id, so it is how a hub is matched to its entry there. The id
 * identifies and grants nothing — every signed-in phone already reads it before it registers
 * (`personalDeviceApp.getPushRelayInfo`), and the relay authorises a send by the phone's own
 * credential, never by the hub id.
 */
import { CopyButton, useSystem } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../contexts/auth-context'

export function PushRelayHubId(): ReactElement | null {
  const { t } = useTranslation()
  const system = useSystem()
  const isAdmin = useAuth().user?.isAdmin === true
  const info = useQuery({
    queryKey: ['personalDeviceApp', 'getPushRelayInfo'],
    queryFn: () => system.trpcClient.personalDeviceApp.getPushRelayInfo.query({}),
    enabled: isAdmin,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  // Unanswered, failed (no phone support on this hub) or answered without an id is not an empty
  // id: the line is not drawn.
  const hubId = info.data?.hubId
  if (!isAdmin || hubId === undefined || hubId === '') return null
  const label = t('system.notificationTargets.relayHubId', 'Push relay hub ID')
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-foreground-muted">
      <span>{label}</span>
      <span data-testid="push-relay-hub-id" className="break-all font-mono text-foreground">
        {hubId}
      </span>
      <CopyButton
        value={hubId}
        srLabel={t('system.notificationTargets.relayHubIdCopy', 'Copy the push relay hub ID')}
      />
      <span className="basis-full">
        {t(
          'system.notificationTargets.relayHubIdHint',
          "The anonymous name this hub's phones are listed under at the push relay.",
        )}
      </span>
    </div>
  )
}
