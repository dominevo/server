/**
 * The browser's byte path for Net tools files (D1156), served by the hub:
 *
 *   GET /download/…   → the file or one range of it (`download-plane.ts`)
 *   GET, PUT /edit/…  → a text read to be edited, and saved (`edit-plane.ts`)
 *   PUT /upload/<hostId>/<shareId>?path=<relative>[&replace=1]  → writes a file from the body (here)
 *
 * Bytes move reach node → hub → browser (and back). A share the hub reaches itself uses
 * peer-bytes tickets (D613, same-host); a share reached from ANOTHER node uses a node stream
 * (planning#1168): the node checks the path first (a refusal mints no stream), the hub opens the
 * stream and pipes it to or from the HTTP body, honouring write()/drain both ways, and a browser
 * that goes away ends the session. Every plane needs the `net-tools.use` feature and
 * reaches only the caller's own hosts (D1170); the caller is the one the hub wrote.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  type AddonDataPlane,
  type AddonDataPlaneHandle,
  type DataPlaneHandler,
  NET_TOOLS_USE_FEATURE,
  type PeerBytesHandlerResponse,
} from '@dominevo/types'
import { callerOf } from './caller.js'
import { createDownloadHandler } from './download-plane.js'
import { createEditHandler } from './edit-plane.js'
import {
  type FileAddress,
  type FilesDataPlaneDeps,
  answer,
  parseAddress,
  refuseNoCaller,
  refuseOpen,
  remoteNodeOf,
  statusOf,
} from './file-http.js'

export const DOWNLOAD_PREFIX = 'download'
export const UPLOAD_PREFIX = 'upload'
export const EDIT_PREFIX = 'edit'
const UPLOAD_LABEL = 'net-tools upload'

/** A browser that stopped sending and a host that stopped taking look the same: no progress. */
export const DEFAULT_UPLOAD_IDLE_MS = 60_000

/**
 * `replace=1` on an upload: the person was told a file of that name is there and said to replace it.
 * Anything else writes a NEW file and is refused `exists` when the name is taken.
 */
const fileOf = ({ params, ...address }: FileAddress) => ({
  ...address,
  replace: params.get('replace') === '1',
})

/** The node's one-line answer after an upload's EOF: `{"kind":"written","bytes":n}` or a refusal. */
function parseUploadAnswer(text: string): { reason: string; bytes?: number } {
  const line = text.split('\n')[0] ?? ''
  try {
    const parsed: unknown = JSON.parse(line)
    if (typeof parsed === 'object' && parsed !== null) {
      const kind = 'kind' in parsed ? parsed.kind : undefined
      if (kind === 'written' && 'bytes' in parsed && typeof parsed.bytes === 'number')
        return { reason: 'written', bytes: parsed.bytes }
      if (kind === 'refused' && 'reason' in parsed && typeof parsed.reason === 'string')
        return { reason: parsed.reason }
    }
  } catch {
    // falls through: no usable answer
  }
  return { reason: 'failed' }
}

/** An upload to a host reached from another node: the request body is piped into the node stream. */
async function remoteUpload(
  deps: FilesDataPlaneDeps,
  idleMs: number,
  owner: string,
  a: FileAddress,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  req.on('error', () => undefined)
  if (deps.nodeStreams === undefined) {
    req.resume()
    return answer(res, 503, { reason: 'no-node-streams' })
  }
  const offer = await deps.files.offerUploadStream({ ...fileOf(a), owner })
  if (offer.kind !== 'offer') {
    // A refused upload never read the body: drain it so the browser gets the answer.
    req.resume()
    return answer(res, statusOf(offer.reason), { reason: offer.reason })
  }
  const tags = { hostId: a.hostId, nodeId: offer.reachNodeId }
  const opened = await deps.nodeStreams.open(offer.offer)
  if (opened.kind !== 'session') {
    req.resume()
    return refuseOpen(deps, res, a.hostId, opened.code, opened.detail)
  }
  const { session } = opened
  const wire = session.stream
  wire.on('error', () => undefined)
  let received = 0
  let answerText = ''
  let stopped: string | null = null
  let idle: ReturnType<typeof setTimeout> | null = null
  const disarm = (): void => {
    if (idle !== null) clearTimeout(idle)
    idle = null
  }
  // The one way an upload stops short: the node sees the session end before EOF, discards the
  // partial file and releases its SFTP session.
  const stop = (cause: 'browser-aborted' | 'idle-timeout'): void => {
    if (stopped !== null) return
    stopped = cause
    disarm()
    deps.logger.warn('net-files: remote upload torn down', {
      tags,
      meta: { cause, receivedBytes: received, ...(cause === 'idle-timeout' ? { idleMs } : {}) },
    })
    session.end('error')
    if (cause === 'idle-timeout') req.destroy()
  }
  const progress = (): void => {
    if (stopped !== null) return
    disarm()
    idle = setTimeout(() => stop('idle-timeout'), idleMs)
  }
  req.once('close', () => {
    if (req.complete) disarm()
    else stop('browser-aborted')
  })
  progress()
  req.on('data', (chunk: Buffer) => {
    received += chunk.length
    progress()
    if (wire.write(chunk)) return
    req.pause()
    wire.once('drain', () => {
      progress()
      req.resume()
    })
  })
  // Half-close: the node sees EOF, finishes the write, and answers one line.
  req.once('end', () => wire.end())
  const wireDone = new Promise<void>((resolve) => {
    wire.once('end', resolve)
    wire.once('close', resolve)
    wire.once('error', () => resolve())
  })
  wire.on('data', (chunk: Buffer) => {
    answerText += chunk.toString('utf8')
  })
  // The node's answer is read to its end, not just until the session is reported over.
  const [ended] = await Promise.all([session.ended, wireDone])
  disarm()
  if (stopped !== null) return answer(res, 499, { reason: stopped })
  const result = parseUploadAnswer(answerText)
  const complete = result.reason === 'written' && result.bytes === received
  deps.logger.info('net-files: remote upload finished', {
    tags,
    meta: {
      outcome: complete ? 'complete' : result.reason,
      receivedBytes: received,
      writtenBytes: result.bytes ?? null,
      sessionEnd: ended.reason,
    },
  })
  if (complete) return answer(res, 201, { kind: 'written', bytes: received })
  req.resume()
  return answer(res, result.reason === 'written' ? 502 : statusOf(result.reason), {
    reason: result.reason === 'written' ? 'failed' : result.reason,
  })
}

export function createUploadHandler(deps: FilesDataPlaneDeps): DataPlaneHandler {
  const idleMs = deps.uploadIdleMs ?? DEFAULT_UPLOAD_IDLE_MS
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'PUT') return answer(res, 405, { reason: 'method-not-allowed' })
    const caller = callerOf(req)
    if (caller === null) return refuseNoCaller(deps, res)
    const a = parseAddress(req.url)
    if (a === null) return answer(res, 400, { reason: 'bad-request' })
    const remoteNodeId = await remoteNodeOf(deps, caller.userId, a.hostId)
    if (remoteNodeId !== null) return remoteUpload(deps, idleMs, caller.userId, a, req, res)
    const peerBytes = deps.peerBytes
    if (peerBytes === undefined) return answer(res, 503, { reason: 'no-byte-transport' })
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
      // Answered: the connection closing after this is the hub's proxy, not a browser leaving.
      settled = true
      disarm()
      deps.logger.warn('net-files: upload offer refused', {
        meta: { code: offer.code },
      })
      return answer(res, 503, { reason: 'failed', detail: offer.code })
    }
    const result = await deps.files.upload({
      ...fileOf(a),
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
 * Who may reach each plane, in ONE place: all need the `net-tools.use` feature (an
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
    await dataPlane.serve({
      prefix: EDIT_PREFIX,
      access: 'authenticated',
      feature: NET_TOOLS_USE_FEATURE,
      handler: createEditHandler(deps),
    }),
  ]
}
