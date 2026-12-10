/**
 * Whether the Network page warns that no TURN server is configured.
 *
 * A UI claims something is ABSENT only from a query that ANSWERED with nothing: a pending or
 * failed read says nothing, so it never raises the warning.
 */
import type { CapabilityPresence } from '@dominevo/ui-library'

/** `turn-provider.getTurnServers` as React Query reports it, narrowed to what the decision reads. */
export interface TurnServersAnswer {
  readonly status: 'pending' | 'error' | 'success'
  readonly data?: readonly { readonly urls: string | readonly string[] }[] | undefined
}

const TURN_URL = /^turns?:/i

function isRelay(urls: string | readonly string[]): boolean {
  const list = typeof urls === 'string' ? [urls] : urls
  return list.some((url) => TURN_URL.test(url.trim()))
}

export function shouldWarnNoTurn(
  presence: CapabilityPresence,
  servers: TurnServersAnswer,
): boolean {
  if (presence === 'pending' || presence === 'unknown') return false
  // No provider installed at all: the registry answered, there is nothing to ask.
  if (presence === 'absent') return true
  if (servers.status !== 'success' || servers.data === undefined) return false
  // A STUN-only entry cannot relay media, so it does not count as a TURN server.
  return !servers.data.some((server) => isRelay(server.urls))
}
