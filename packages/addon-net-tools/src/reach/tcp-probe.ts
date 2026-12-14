import { connect } from 'node:net'
import type { NetReachTcpProbeResult } from '@dominevo/types'

export const TCP_PROBE_TIMEOUT_MS = 5_000

/** Open a TCP connection to `address:port` and hang up; how long the accept took, or why not. */
export function tcpProbe(
  address: string,
  port: number,
  timeoutMs: number = TCP_PROBE_TIMEOUT_MS,
): Promise<NetReachTcpProbeResult> {
  return new Promise((resolve) => {
    const startedAt = Date.now()
    const socket = connect({ host: address, port })
    let settled = false
    const settle = (result: NetReachTcpProbeResult): void => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(timeoutMs, () =>
      settle({
        kind: 'refused',
        reason: 'unreachable',
        detail: `no answer within ${timeoutMs / 1000}s`,
      }),
    )
    socket.once('connect', () => settle({ kind: 'open', latencyMs: Date.now() - startedAt }))
    socket.once('error', (err) =>
      settle({ kind: 'refused', reason: 'unreachable', detail: err.message }),
    )
  })
}
