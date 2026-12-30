/**
 * A socket opened with a token of a live-view grant (D1336) is judged once, at its upgrade: it is
 * closed when the grant ends.
 */
import { randomUUID } from 'node:crypto'
import { SESSION_ENDED_CLOSE_CODE, SESSION_ENDED_CLOSE_REASON } from './session-connections.js'
import { getLiveViewGrants, type LiveViewGrants } from './live-view-grants.js'

export interface GrantBoundSocket {
  close(code: number, reason: string): void
  once(event: 'close', listener: () => void): unknown
}

export function endWithLiveViewGrant(
  socket: GrantBoundSocket,
  ref: string | undefined,
  grants: Pick<LiveViewGrants, 'hold'> = getLiveViewGrants(),
): void {
  if (ref === undefined) return
  const release = grants.hold(ref, randomUUID(), () =>
    socket.close(SESSION_ENDED_CLOSE_CODE, SESSION_ENDED_CLOSE_REASON),
  )
  socket.once('close', release)
}
