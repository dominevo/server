/**
 * The browser's byte path for Net tools files (D1156), served by the hub:
 *
 *   GET /download/<hostId>/<shareId>?path=<relative>   → the file, as an attachment
 *   GET …/download/…?path=<relative>&check=1          → 204 when it WOULD download, else the refusal
 *   PUT /upload/<hostId>/<shareId>?path=<relative>     → writes a NEW file from the body
 *
 * Bytes move reach node → hub → browser (and back) through peer-bytes tickets
 * (D613), which are same-host: a share reached from a node other than the hub
 * is refused by name, never tried. Both directions need the `net-tools.use` feature and
 * reach only the caller's own hosts (D1170); the caller is the one the hub wrote.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  type AddonDataPlane,
  type AddonDataPlaneHandle,
  type AddonPeerBytes,
  type DataPlaneHandler,
  type IScopedLogger,
  NET_TOOLS_USE_FEATURE,
  type PeerBytesHandlerResponse,
} from '@dominevo/types'
import { callerOf } from './caller.js'
import type { FilesService } from './files-provider.js'

export const DOWNLOAD_PREFIX = 'download'
export const UPLOAD_PREFIX = 'upload'
const UPLOAD_LABEL = 'net-tools upload'

export interface FilesDataPlaneDeps {
  readonly files: FilesService
  readonly peerBytes: AddonPeerBytes | undefined
  /** The host part of this process's node id: tickets work only on it. */
  readonly ownNodeId: string
  readonly logger: IScopedLogger
  /** How long an upload may move no byte in either direction before it is torn down. */
  readonly uploadIdleMs?: number
}

/** A browser that stopped sending and a host that stopped taking look the same: no progress. */
export const DEFAULT_UPLOAD_IDLE_MS = 60_000

interface FileAddress {
  readonly hostId: string
  readonly shareId: string
  readonly path: string
  /** `check=1`: answer whether the file would download, without sending it. */
  readonly check: boolean
}

function parseAddress(url: string | undefined): FileAddress | null {
  if (url === undefined) return null
  const [rawPath = '', query = ''] = url.split('?')
  const parts = rawPath.split('/').filter((p) => p.length > 0)
  const [hostId, shareId] = parts
  if (parts.length !== 2 || hostId === undefined || shareId === undefined) return null
  const params = new URLSearchParams(query)
  const path = params.get('path')
  if (path === null || path.length === 0) return null
  return {
    hostId: decodeURIComponent(hostId),
    shareId: decodeURIComponent(shareId),
    path,
    check: params.get('check') === '1',
  }
}

function answer(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

/** A refusal reason → the HTTP status a browser should see. The body always names the reason. */
function statusOf(reason: string): number {
  if (reason === 'not-found' || reason === 'unknown-host' || reason === 'unknown-share') return 404
  if (reason === 'exists' || reason === 'host-key-unknown' || reason === 'host-key-changed')
    return 409
  if (reason === 'read-only' || reason === 'kind-not-supported' || reason === 'not-a-file')
    return 400
  return 502
}

/** RFC 5987: a name that survives any character, with an ASCII fallback. */
function attachment(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

async function onHub(deps: FilesDataPlaneDeps, owner: string, a: FileAddress, res: ServerResponse) {
  const reachNodeId = await deps.files.reachNodeOf(owner, a.hostId)
  if (reachNodeId === null || reachNodeId === deps.ownNodeId) return true
  deps.logger.warn('net-files: byte path refused, the host is reached from another node', {
    meta: { hostId: a.hostId, reachNodeId },
  })
  answer(res, 501, {
    reason: 'reach-node-bytes-unsupported',
    detail: `files of a host reached from ${reachNodeId} cannot be transferred yet`,
  })
  return false
}

/** The hub wrote no caller: nothing is read and nothing is minted. Named, never silent (D391). */
function refuseNoCaller(deps: FilesDataPlaneDeps, res: ServerResponse): void {
  deps.logger.warn('net-files: byte path refused, no caller', {
    meta: { reason: 'no-caller' },
  })
  answer(res, 401, { reason: 'no-caller' })
}

export function createDownloadHandler(deps: FilesDataPlaneDeps): DataPlaneHandler {
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'GET') return answer(res, 405, { reason: 'method-not-allowed' })
    const caller = callerOf(req)
    if (caller === null) return refuseNoCaller(deps, res)
    const a = parseAddress(req.url)
    if (a === null) return answer(res, 400, { reason: 'bad-request' })
    if (deps.peerBytes === undefined) return answer(res, 503, { reason: 'no-byte-transport' })
    if (!(await onHub(deps, caller.userId, a, res))) return
    // The page asks first, with a request it can read the refusal of, and only then lets
    // the browser fetch the file itself (a navigation cannot show a JSON refusal). A check
    // authorizes and looks, and mints NO offer: offers are capped per process, and a
    // caller who may only browse must not be able to use them up.
    if (a.check) {
      const checked = await deps.files.checkFile({
        ...a,
        owner: caller.userId,
      })
      if (checked.kind !== 'file')
        return answer(res, statusOf(checked.reason), {
          reason: checked.reason,
        })
      res.writeHead(204, { 'cache-control': 'no-store' })
      res.end()
      return
    }
    const offer = await deps.files.offerFile({ ...a, caller })
    if (offer.kind !== 'offered')
      return answer(res, statusOf(offer.reason), { reason: offer.reason })
    const opened = await deps.peerBytes.open(offer.ticket)
    if (opened.kind !== 'body') {
      deps.logger.warn('net-files: download could not open its ticket', {
        meta: { hostId: a.hostId, code: opened.code },
      })
      return answer(res, 502, { reason: 'failed', detail: opened.code })
    }
    const { stream } = opened.body
    let sent = 0
    let done = false
    const finish = (outcome: string): void => {
      if (done) return
      done = true
      deps.logger.info('net-files: download finished', {
        meta: {
          hostId: a.hostId,
          outcome,
          sentBytes: sent,
          declaredBytes: offer.size,
        },
      })
    }
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': String(offer.size),
      'content-disposition': attachment(offer.name),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    // No chunk the socket has not taken (D447).
    stream.on('data', (chunk: Buffer) => {
      sent += chunk.length
      if (res.write(chunk)) return
      stream.pause()
      res.once('drain', () => stream.resume())
    })
    stream.once('end', () => {
      res.end()
      finish('complete')
    })
    stream.once('error', (err: Error) => {
      res.destroy(err)
      finish('read-error')
    })
    res.once('close', () => {
      if (!done) opened.body.cancel('browser closed the download')
      finish('peer-closed')
    })
  }
}

export function createUploadHandler(deps: FilesDataPlaneDeps): DataPlaneHandler {
  const idleMs = deps.uploadIdleMs ?? DEFAULT_UPLOAD_IDLE_MS
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'PUT') return answer(res, 405, { reason: 'method-not-allowed' })
    const caller = callerOf(req)
    if (caller === null) return refuseNoCaller(deps, res)
    const a = parseAddress(req.url)
    if (a === null) return answer(res, 400, { reason: 'bad-request' })
    const peerBytes = deps.peerBytes
    if (peerBytes === undefined) return answer(res, 503, { reason: 'no-byte-transport' })
    if (!(await onHub(deps, caller.userId, a, res))) return
    const declared = Number(req.headers['content-length'])
    const declaredBytes = Number.isFinite(declared) ? declared : null

    let settled = false
    // One teardown for every way an upload stops short. The tunnel to the reach side is
    // destroyed with an error, so its SFTP write fails, removes the partial file and
    // releases the session instead of waiting for bytes that will never come.
    let received = 0
    let tunnel: PeerBytesHandlerResponse | null = null
    let stopped: string | null = null
    let idle: ReturnType<typeof setTimeout> | null = null
    const disarm = (): void => {
      if (idle !== null) clearTimeout(idle)
      idle = null
    }
    const stop = (cause: 'browser-aborted' | 'idle-timeout'): void => {
      if (stopped !== null || settled) return
      stopped = cause
      disarm()
      deps.logger.warn('net-files: upload torn down', {
        meta: {
          hostId: a.hostId,
          shareId: a.shareId,
          path: a.path,
          cause,
          receivedBytes: received,
          declaredBytes,
          ...(cause === 'idle-timeout' ? { idleMs } : {}),
        },
      })
      tunnel?.destroy(new Error(`upload ${cause}`))
      if (cause === 'idle-timeout') req.destroy()
    }
    const progress = (): void => {
      if (stopped !== null) return
      disarm()
      idle = setTimeout(() => stop('idle-timeout'), idleMs)
    }
    // Measured on Node 24: a browser that goes away emits `aborted`, then `error`
    // (ECONNRESET), then `close` with `complete` still false. `close` is the one event
    // every ending shares, and `complete` tells the whole body from a cut one.
    req.once('close', () => {
      if (req.complete) disarm()
      else stop('browser-aborted')
    })
    // Set before any await: an abort during the offer must not surface as an unhandled error.
    req.on('error', () => undefined)
    progress()

    // The request body is the ONE body of this offer; the reach side pulls it.
    const offer = await peerBytes.offer({
      label: UPLOAD_LABEL,
      ...(declaredBytes !== null ? { declaredBytes } : {}),
      handler: (_ticketReq, out) => {
        tunnel = out
        if (stopped !== null) {
          out.destroy(new Error(`upload ${stopped}`))
          return
        }
        out.writeHead(200, { 'content-type': 'application/octet-stream' })
        req.on('data', (chunk: Buffer) => {
          received += chunk.length
          progress()
          if (out.write(chunk)) return
          req.pause()
          out.once('drain', () => {
            progress()
            req.resume()
          })
        })
        req.once('end', () => out.end())
        out.once('close', () => {
          disarm()
          req.resume()
        })
      },
    })
    if (offer.kind !== 'ticket') {
      disarm()
      deps.logger.warn('net-files: upload offer refused', {
        meta: { code: offer.code },
      })
      return answer(res, 503, { reason: 'failed', detail: offer.code })
    }
    const result = await deps.files.upload({
      ...a,
      owner: caller.userId,
      ticket: offer.ticket,
    })
    settled = true
    disarm()
    if (result.kind === 'written') return answer(res, 201, { kind: 'written', bytes: result.bytes })
    // A refused upload never read the body: drain it so the browser gets the answer.
    req.resume()
    return answer(res, statusOf(result.reason), { reason: result.reason })
  }
}

/**
 * Who may reach each direction, in ONE place: both need the `net-tools.use` feature (an
 * administrator holds it), and the hosts they reach are the caller's own — the handlers pass
 * the hub-stamped caller down to the owner-scoped registry. The addon registers its planes
 * through this and nothing else.
 */
export async function serveFilePlanes(
  dataPlane: AddonDataPlane,
  deps: FilesDataPlaneDeps,
): Promise<readonly AddonDataPlaneHandle[]> {
  return [
    await dataPlane.serve({
      prefix: DOWNLOAD_PREFIX,
      access: 'authenticated',
      feature: NET_TOOLS_USE_FEATURE,
      handler: createDownloadHandler(deps),
    }),
    await dataPlane.serve({
      prefix: UPLOAD_PREFIX,
      access: 'authenticated',
      feature: NET_TOOLS_USE_FEATURE,
      handler: createUploadHandler(deps),
    }),
  ]
}
