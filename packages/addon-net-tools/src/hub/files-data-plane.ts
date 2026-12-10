/**
 * The browser's byte path for Net tools files (D1155), served by the hub:
 *
 *   GET /download/<hostId>/<shareId>?path=<relative>   → the file, as an attachment
 *   PUT /upload/<hostId>/<shareId>?path=<relative>     → writes a NEW file from the body
 *
 * Bytes move reach node → hub → browser (and back) through peer-bytes tickets
 * (D613), which are same-host: a share reached from a node other than the hub
 * is refused by name, never tried. Two prefixes because the two directions have
 * different audiences: browsing is a feature, writing is admin only.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddonPeerBytes, DataPlaneHandler, IScopedLogger } from '@dominevo/types'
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
}

interface FileAddress {
  readonly hostId: string
  readonly shareId: string
  readonly path: string
}

function parseAddress(url: string | undefined): FileAddress | null {
  if (url === undefined) return null
  const [rawPath = '', query = ''] = url.split('?')
  const parts = rawPath.split('/').filter((p) => p.length > 0)
  const [hostId, shareId] = parts
  if (parts.length !== 2 || hostId === undefined || shareId === undefined) return null
  const path = new URLSearchParams(query).get('path')
  if (path === null || path.length === 0) return null
  return { hostId: decodeURIComponent(hostId), shareId: decodeURIComponent(shareId), path }
}

function answer(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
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

async function onHub(deps: FilesDataPlaneDeps, a: FileAddress, res: ServerResponse) {
  const reachNodeId = await deps.files.reachNodeOf(a.hostId)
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

export function createDownloadHandler(deps: FilesDataPlaneDeps): DataPlaneHandler {
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'GET') return answer(res, 405, { reason: 'method-not-allowed' })
    const a = parseAddress(req.url)
    if (a === null) return answer(res, 400, { reason: 'bad-request' })
    if (deps.peerBytes === undefined) return answer(res, 503, { reason: 'no-byte-transport' })
    if (!(await onHub(deps, a, res))) return
    const offer = await deps.files.offerFile(a)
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
        meta: { hostId: a.hostId, outcome, sentBytes: sent, declaredBytes: offer.size },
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
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'PUT') return answer(res, 405, { reason: 'method-not-allowed' })
    const a = parseAddress(req.url)
    if (a === null) return answer(res, 400, { reason: 'bad-request' })
    const peerBytes = deps.peerBytes
    if (peerBytes === undefined) return answer(res, 503, { reason: 'no-byte-transport' })
    if (!(await onHub(deps, a, res))) return
    const declared = Number(req.headers['content-length'])
    // The request body is the ONE body of this offer; the reach side pulls it.
    const offer = await peerBytes.offer({
      label: UPLOAD_LABEL,
      ...(Number.isFinite(declared) ? { declaredBytes: declared } : {}),
      handler: (_ticketReq, out) => {
        out.writeHead(200, { 'content-type': 'application/octet-stream' })
        req.on('data', (chunk: Buffer) => {
          if (out.write(chunk)) return
          req.pause()
          out.once('drain', () => req.resume())
        })
        req.once('end', () => out.end())
        req.once('error', (err: Error) => out.destroy(err))
        out.once('close', () => req.resume())
      },
    })
    if (offer.kind !== 'ticket') {
      deps.logger.warn('net-files: upload offer refused', { meta: { code: offer.code } })
      return answer(res, 503, { reason: 'failed', detail: offer.code })
    }
    const result = await deps.files.upload({ ...a, ticket: offer.ticket })
    if (result.kind === 'written') return answer(res, 201, { kind: 'written', bytes: result.bytes })
    // A refused upload never read the body: drain it so the browser gets the answer.
    req.resume()
    return answer(res, statusOf(result.reason), { reason: result.reason })
  }
}
