/** The keys of a remote-style tile on the phone: `useKeyHolds` over the connection of the app. */
import { logger, useCapClient } from '@dominevo/viewer-kit'
import { useMemo } from 'react'
import {
  type KeyHandlers,
  type KeyLimits,
  type KeyOutcome,
  type KeyTransport,
  useKeyHolds,
} from '../../dashboards/data/use-key-holds'
import { COMMAND_DEADLINE_MS, failedSend, type Sent } from './send'

export type { KeyHandlers, KeyLimits }

const OPTIONS = { deadlineMs: COMMAND_DEADLINE_MS }

function sentOf(outcome: KeyOutcome): Sent {
  switch (outcome.kind) {
    case 'ran':
      return { kind: 'ran', tile: null, pending: false }
    case 'refused':
      return { kind: 'refused', reason: 'refused.unavailable' }
    case 'unknown':
      return { kind: 'unknown' }
    default:
      return failedSend(outcome.error)
  }
}

export function useRemoteKeys(
  deviceId: number,
  limits: KeyLimits,
  onResult: (role: string, sent: Sent) => void,
): KeyHandlers {
  const client = useCapClient()
  const transport = useMemo(
    (): KeyTransport => ({
      send: (role) =>
        client.mutate('remote', 'sendCommand', { deviceId, role, repeat: 1 }, OPTIONS),
      holdStart: (role) => client.mutate('remote', 'holdStart', { deviceId, role }, OPTIONS),
      holdRenew: (holdId) => client.mutate('remote', 'holdRenew', { holdId }, OPTIONS),
      holdStop: (holdId) => client.mutate('remote', 'holdStop', { holdId }, OPTIONS),
      note: (message, role) =>
        logger.info('dashboards', message, {
          tags: { deviceId },
          ...(role !== undefined && { role }),
        }),
    }),
    [client, deviceId],
  )
  return useKeyHolds(transport, limits, (role, outcome) => onResult(role, sentOf(outcome)))
}
