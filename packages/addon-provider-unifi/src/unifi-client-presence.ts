/** The `presence` slice of a network client, derived from its controller snapshot. Pure. */
import type { PresenceStatus } from '@dominevo/types'
import type { UnifiClientSnapshot } from './unifi-client-contract.js'

/**
 * `lastChangedAt` is when the client came or left, not when the controller was last read. The first
 * answer after "unknown" is no change anybody saw: since when stays not known (`0`).
 */
export function clientPresenceStatus(
  client: UnifiClientSnapshot,
  before: PresenceStatus,
  now: number,
): PresenceStatus {
  const state = client.connected ? 'home' : 'not_home'
  const isChange = before.state !== state && before.state !== 'unknown'
  return {
    state,
    location: client.ip,
    gps: null,
    lastChangedAt: isChange ? now : before.lastChangedAt,
  }
}
