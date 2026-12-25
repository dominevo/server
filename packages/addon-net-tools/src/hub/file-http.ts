/** What every byte plane of Net tools files shares: the address in the URL, the answers, who is asking. */
import type { ServerResponse } from 'node:http'
import type { AddonNodeStreams, AddonPeerBytes, IScopedLogger } from '@dominevo/types'
import type { FilesService } from './files-provider.js'

export interface FilesDataPlaneDeps {
  readonly files: FilesService
  readonly peerBytes: AddonPeerBytes | undefined
  /** Opens the node stream of a host reached from another node. */
  readonly nodeStreams?: AddonNodeStreams | undefined
  /** The host part of this process's node id: tickets work only on it. */
  readonly ownNodeId: string
  readonly logger: IScopedLogger
  /** How long an upload may move no byte in either direction before it is torn down. */
  readonly uploadIdleMs?: number
}

export interface FileAddress {
  readonly hostId: string
  readonly shareId: string
  readonly path: string
  readonly params: URLSearchParams
}

/** `/<hostId>/<shareId>?path=<relative>`, or `null` when it is not one. */
export function parseAddress(url: string | undefined): FileAddress | null {
  if (url === undefined) return null
  const [rawPath = '', query = ''] = url.split('?')
  const parts = rawPath.split('/').filter((p) => p.length > 0)
  const [hostId, shareId] = parts
  if (parts.length !== 2 || hostId === undefined || shareId === undefined) return null
  const params = new URLSearchParams(query)
  const path = params.get('path')
  if (path === null || path.length === 0) return null
  try {
    return {
      hostId: decodeURIComponent(hostId),
      shareId: decodeURIComponent(shareId),
      path,
      params,
    }
  } catch {
    // A broken percent escape is the client's mistake, not a crash of the request.
    return null
  }
}

export function answer(res: ServerResponse, status: number, body: object): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

/** Every reason not listed here is a machine or a node that did not do its part: 502. */
const STATUS_BY_REASON: ReadonlyMap<string, number> = new Map([
  ['bad-request', 400],
  ['read-only', 400],
  ['kind-not-supported', 400],
  ['not-a-file', 400],
  ['denied', 403],
  ['not-found', 404],
  ['unknown-host', 404],
  ['unknown-share', 404],
  ['exists', 409],
  ['host-key-unknown', 409],
  ['host-key-changed', 409],
  ['too-large', 413],
  ['not-text', 415],
  ['node-offline', 503],
  ['no-byte-transport', 503],
  ['no-node-streams', 503],
])

/** A refusal reason → the HTTP status a browser should see. The body always names the reason. */
export const statusOf = (reason: string): number => STATUS_BY_REASON.get(reason) ?? 502

/** RFC 5987: a name that survives any character, with an ASCII fallback. */
export function disposition(kind: 'attachment' | 'inline', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_')
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

/** The node a host is reached from when it is NOT this process's, else `null` (an unknown host reads as local: the service refuses it by name). */
export async function remoteNodeOf(
  deps: FilesDataPlaneDeps,
  owner: string,
  hostId: string,
): Promise<string | null> {
  const reachNodeId = await deps.files.reachNodeOf(owner, hostId)
  return reachNodeId === null || reachNodeId === deps.ownNodeId ? null : reachNodeId
}

/** The hub wrote no caller: nothing is read and nothing is minted. Named, never silent (D391). */
export function refuseNoCaller(deps: FilesDataPlaneDeps, res: ServerResponse): void {
  deps.logger.warn('net-files: byte path refused, no caller', {
    meta: { reason: 'no-caller' },
  })
  answer(res, 401, { reason: 'no-caller' })
}

/** Why a node stream could not be opened, as the HTTP answer: the hub never saw a byte. */
export function refuseOpen(
  deps: FilesDataPlaneDeps,
  res: ServerResponse,
  hostId: string,
  code: string,
  detail: string,
): void {
  deps.logger.warn('net-files: the node stream could not be opened', {
    tags: { hostId },
    meta: { code },
  })
  answer(res, 502, { reason: code, detail })
}
