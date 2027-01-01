/**
 * The keys of a remote-style tile on the web page: which of them the device has, and `useKeyHolds`
 * over the connection of the page.
 */
import { useTrpcClient } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../../contexts/auth-context'
import { sendNow } from '../../admin/send-now'
import { NOT_READY_RETRY } from '../../data/read-errors'
import {
  type KeyHandlers,
  type KeyOutcome,
  type KeyTransport,
  useKeyHolds,
} from '../../data/use-key-holds'
import { callProblem } from '../../detail/call-problem'
import type { KeyRests } from '../../model/quick-keys'

/** A layout changes when somebody edits it: a tile looked at again after this reads it again. */
const KEPT_MS = 60_000

/** `deviceId` absent = no tile asks for it. `null`: not said yet, or it could not be read. */
export function useRemoteRoles(deviceId: number | undefined): ReadonlySet<string> | null {
  const client = useTrpcClient()
  const callerId = useAuth().user?.id
  const read = useQuery({
    queryKey: ['dashboards', callerId, 'remote-roles', deviceId],
    enabled: deviceId !== undefined,
    networkMode: 'always',
    staleTime: KEPT_MS,
    ...NOT_READY_RETRY,
    queryFn: async (): Promise<readonly string[]> => {
      if (deviceId === undefined) return []
      const [layout, described] = await Promise.all([
        client.remote.getLayout.query({ deviceId }),
        client.mediaPlayerCommands.describe.query({ deviceId }),
      ])
      if (layout === null) return []
      const answered = new Set(
        described.roles.filter(({ resolution }) => resolution !== 'absent').map(({ role }) => role),
      )
      return layout.buttons.map(({ role }) => role).filter((role) => answered.has(role))
    },
  })
  return deviceId === undefined || read.data === undefined ? null : new Set(read.data)
}

/**
 * A hold is the hub's from the moment it starts: nothing ends it but a stop, or its limit. A window
 * that loses the keyboard and a tab that is hidden never send the lift of the key, so they end it.
 */
function useReleasedWhenAway(release: () => void): void {
  useEffect(() => {
    const hidden = (): void => {
      if (document.visibilityState === 'hidden') release()
    }
    window.addEventListener('blur', release)
    window.addEventListener('pagehide', release)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('blur', release)
      window.removeEventListener('pagehide', release)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [release])
}

/** `tell` is given why a key did nothing, and `null` when one ran. */
export function useRemoteKeys(
  deviceId: number,
  rests: KeyRests,
  tell: (problem: string | null) => void,
): KeyHandlers {
  const client = useTrpcClient()
  const { t } = useTranslation()
  const transport = useMemo(
    (): KeyTransport => ({
      send: (role) =>
        sendNow((signal) =>
          client.remote.sendCommand.mutate({ deviceId, role, repeat: 1 }, { signal }),
        ),
      holdStart: (role) =>
        sendNow((signal) => client.remote.holdStart.mutate({ deviceId, role }, { signal })),
      holdRenew: (holdId) => client.remote.holdRenew.mutate({ holdId }),
      holdStop: (holdId) => client.remote.holdStop.mutate({ holdId }),
      // The page has no log of its own: a key that is not sent is one that is drawn disabled.
      note: () => undefined,
    }),
    [client, deviceId],
  )
  const told = (outcome: KeyOutcome): string | null => {
    switch (outcome.kind) {
      case 'ran':
        return null
      case 'refused':
        return outcome.reason === undefined
          ? t('dashboards.remoteKeys.refused')
          : t(`remote.test.refused.${outcome.reason}`, {
              detail: outcome.detail ?? '',
              defaultValue: t('dashboards.remoteKeys.refused'),
            })
      case 'unknown':
        return t('dashboards.remoteKeys.unknown')
      default:
        return callProblem(outcome.error, t)
    }
  }
  const keys = useKeyHolds(transport, rests, (_role, outcome) => tell(told(outcome)))
  useReleasedWhenAway(keys.release)
  return keys
}
