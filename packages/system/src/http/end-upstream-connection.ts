/**
 * The hub asks an addon to end one open connection of a media plane (planning#1368), so the client is
 * told why in the plane's own protocol. The facility answers the call on the addon's listener; the
 * headers are the hub's alone, so no client request can be one.
 */
import { request } from 'node:http'
import {
  type AddonDataPlaneEndpoint,
  CONNECTION_END_HEADER,
  CONNECTION_ID_HEADER,
  DATAPLANE_SECRET_HEADER,
  type HubConnectionEnd,
} from '@dominevo/types'

const END_TIMEOUT_MS = 3_000

/** `true` when the addon knew the connection and is ending it. Never rejects. */
export function endUpstreamConnection(
  endpoint: Pick<AddonDataPlaneEndpoint, 'baseUrl' | 'secret' | 'prefix'>,
  connectionId: string,
  reason: HubConnectionEnd,
): Promise<boolean> {
  return new Promise((resolve) => {
    const req = request(
      `${endpoint.baseUrl}/${endpoint.prefix}`,
      {
        method: 'POST',
        timeout: END_TIMEOUT_MS,
        headers: {
          [DATAPLANE_SECRET_HEADER]: endpoint.secret,
          [CONNECTION_ID_HEADER]: connectionId,
          [CONNECTION_END_HEADER]: reason,
        },
      },
      (res) => {
        res.resume()
        resolve(res.statusCode === 204)
      },
    )
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve(false))
    req.on('close', () => resolve(false))
    req.end()
  })
}
