import { Socket } from 'node:net'
import type { NetPortProbeResult } from '@dominevo/types'

/** TCP-connect one port and hang up. Sends nothing. A failure of any kind is `open: false`. */
export function probePort(
  address: string,
  port: number,
  timeoutMs: number,
): Promise<NetPortProbeResult> {
  return new Promise((resolve) => {
    const socket = new Socket()
    const startedAt = performance.now()
    let settled = false
    const settle = (open: boolean): void => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve({
        port,
        open,
        latencyMs: open ? Math.round(performance.now() - startedAt) : null,
      })
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => settle(true))
    socket.once('timeout', () => settle(false))
    socket.once('error', () => settle(false))
    socket.connect({ host: address, port })
  })
}

export function probePorts(
  address: string,
  ports: readonly number[],
  timeoutMs: number,
): Promise<readonly NetPortProbeResult[]> {
  return Promise.all(ports.map((port) => probePort(address, port, timeoutMs)))
}
