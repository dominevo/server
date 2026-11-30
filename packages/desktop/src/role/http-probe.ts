/**
 * One HTTP GET through a named session partition, so the request is adjudicated
 * by the same certificate policy the window uses. Shared by the viewer windows.
 */
import { net } from 'electron'

/** How long a probe may take before it counts as unreachable. */
export const PROBE_TIMEOUT_MS = 5_000

export type HttpProbeResult =
  | { readonly kind: 'status'; readonly status: number }
  | { readonly kind: 'error'; readonly detail: string }

/**
 * A HEAD-like GET through the hub's own session partition, so the request is
 * adjudicated by the same certificate policy the window uses.
 */
export function httpStatus(url: string, partition: string): Promise<HttpProbeResult> {
  return new Promise<HttpProbeResult>((resolve) => {
    let settled = false
    const finish = (result: HttpProbeResult): void => {
      if (settled) return
      settled = true
      resolve(result)
    }
    let request: Electron.ClientRequest
    try {
      request = net.request({ method: 'GET', url, partition })
    } catch (err: unknown) {
      finish({ kind: 'error', detail: errorText(err) })
      return
    }
    const timer = setTimeout(() => {
      request.abort()
      finish({ kind: 'error', detail: `timed out after ${PROBE_TIMEOUT_MS}ms` })
    }, PROBE_TIMEOUT_MS)
    request.on('response', (response) => {
      clearTimeout(timer)
      response.on('data', () => {
        /* drained — only the status matters */
      })
      response.on('end', () => {
        /* nothing to do */
      })
      finish({ kind: 'status', status: response.statusCode })
    })
    request.on('error', (err: Error) => {
      clearTimeout(timer)
      finish({ kind: 'error', detail: err.message })
    })
    request.end()
  })
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
