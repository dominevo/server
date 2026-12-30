/**
 * The artifact byte plane, served by the hub under `/addon/artifacts/a/`:
 *
 *   GET|HEAD /<id>        the bytes, to an administrator, to any signed-in principal when the row
 *                         says `signed-in` (a device credential included), to the listed users when
 *                         it says `users`. Immutable cache, etag = the id, one `Range`.
 *                         A `media` body is STREAMED from the hub's artifacts storage class (never held
 *                         whole), with a single `Range` (206 / 416); HEAD answers from `stat` and never
 *                         opens the file. `?w=<px>` serves a still or a GIF no wider than the ask.
 *   PUT /upload/<ticket>  the raw image of a ticket `openUpload` handed out, by the person it was
 *                         handed to (never a device credential); answers the staged row's summary.
 *
 * An id handed out before its body exists (D1334) answers 425 `{ state: 'making', readyAtMs,
 * giveUpAtMs }` while the body is waited for and 410 once it is given up, to whom could read it.
 *
 * Every refusal to READ is the same 404 `unknown`: an id that does not exist, one that is
 * malformed and one the caller may not read look alike from outside. The real reason goes to the
 * log, with `tags: { deviceId }` when the request carried a device binding.
 */
import { createReadStream, type ReadStream } from 'node:fs'
import { once } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  ARTIFACT_ID_PATTERN,
  ARTIFACT_MAX_BYTES,
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  type ArtifactReservation,
  type ArtifactRow,
  type CapCaller,
  type DataPlaneHandler,
  type IScopedLogger,
  PEER_BYTES_STALL_MS,
  isResizableArtifactMime,
} from '@dominevo/types'
import { pumpBody } from '../../kernel/moleculer/stream-file-body.js'
import type { ReservationStanding } from './artifact-reservations.js'
import { MediaResizer, parseWidth } from './artifact-resize.js'
import { readCapped } from './artifact-read-capped.js'
import {
  discardRequestBody,
  type DiscardLimits,
  type StartDiscardTimer,
} from '../../http/discard-request-body.js'
import { normalizeImage } from './artifact-image.js'
import type { ArtifactService } from './artifact-service.js'
import type { ArtifactUploadTickets } from './artifact-tickets.js'

export const ARTIFACT_UPLOAD_SEGMENT = 'upload'

/**
 * How far a refused upload is still taken after its 413, so its sender can read the answer
 * (planning#1525). Every discard was paid for with one single-use ticket of a signed-in person,
 * so these bound what ONE ticket can hold: one connection, no memory.
 */
export const ARTIFACT_DISCARD_LIMITS: DiscardLimits = {
  // Five seconds of silence is what an idle keep-alive connection is already allowed by default:
  // a refused upload that stops sending holds its socket no longer than a connection doing nothing.
  idleMs: 5_000,
  // One minute carries the whole byte limit below at about 9 Mbit/s, a modest phone uplink. A
  // slower sender of a larger file is cut: it is the price of a refusal not being a parking place.
  maxMs: 60_000,
  // 64 MB past the refusal covers any single picture a phone or camera writes (a 50-megapixel raw
  // file stays under it); what is larger is not a picture sent by mistake. Dropping it costs CPU only.
  maxBytes: 64 * 1024 * 1024,
}

/** One year, immutable: the bytes behind an id never change, a new crop is a new id. */
export const ARTIFACT_CACHE_CONTROL = 'private, max-age=31536000, immutable'

export interface ArtifactPlaneDeps {
  readonly service: ArtifactService
  readonly tickets: ArtifactUploadTickets
  readonly logger: IScopedLogger
  /** One per plane: the derived widths it remembers. */
  readonly resizer?: MediaResizer
  /** How long a reader may take nothing before it is cut (D447). */
  readonly stallMs?: number
  /** How often the stall check runs. */
  readonly checkEveryMs?: number
  /** How far an oversized upload is still taken after its 413 before the connection is cut. */
  readonly discardLimits?: DiscardLimits
  /** Test seam: arms the discard limits' timers. */
  readonly startDiscardTimer?: StartDiscardTimer
  /** Test seam: opens a body file for a ranged read. Never called for a HEAD. */
  readonly openFile?: (
    path: string,
    range: { readonly start: number; readonly end: number },
  ) => ReadStream
}

/** What differs between the signed-in read and a link read of the same row. */
interface Delivery {
  readonly cacheControl: string
  /** The etag, or null when the reply must never be revalidated (a link spends uses). */
  readonly etag: string | null
  /** Called once per GET that streams body bytes (Range or not); false = refuse (the link is spent). */
  readonly begin?: () => Promise<boolean>
}

export interface ByteRange {
  readonly start: number
  readonly end: number
}

/**
 * Parse a single-range `Range` header against a known length. `null` means "send the whole thing"
 * (absent, malformed, multi-range); `'unsatisfiable'` is a 416.
 */
export function parseByteRange(
  header: string | undefined,
  length: number,
): ByteRange | null | 'unsatisfiable' {
  if (header === undefined) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (match === null) return null
  const rawStart = match[1] ?? ''
  const rawEnd = match[2] ?? ''
  if (rawStart === '' && rawEnd === '') return null
  if (length === 0) return 'unsatisfiable'
  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (suffix === 0) return 'unsatisfiable'
    return { start: Math.max(0, length - suffix), end: length - 1 }
  }
  const start = Number(rawStart)
  if (start >= length) return 'unsatisfiable'
  const end = rawEnd === '' ? length - 1 : Math.min(Number(rawEnd), length - 1)
  if (end < start) return 'unsatisfiable'
  return { start, end }
}

function header(req: IncomingMessage, name: string): string | null {
  const raw = req.headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  return value === undefined || value.length === 0 ? null : value
}

/** The caller the HUB wrote from the verified credential, or null when it wrote none. */
export function callerOfRequest(req: IncomingMessage): CapCaller | null {
  const raw = header(req, CALLER_USER_ID_HEADER)
  if (raw === null) return null
  try {
    const userId = decodeURIComponent(raw)
    return userId === '' ? null : { userId, isAdmin: header(req, CALLER_IS_ADMIN_HEADER) === '1' }
  } catch {
    return null
  }
}

/** The personal device the credential is bound to, or null for a person's session. */
function deviceBindingOf(req: IncomingMessage): number | null {
  const raw = header(req, CALLER_DEVICE_BINDING_HEADER)
  if (raw === null) return null
  const id = Number(raw)
  return Number.isInteger(id) ? id : null
}

/** `tags: { deviceId }` for a log line about a request that carried a device binding, else nothing. */
function deviceTagsOf(req: IncomingMessage): { readonly tags?: { readonly deviceId: number } } {
  const deviceId = deviceBindingOf(req)
  return deviceId === null ? {} : { tags: { deviceId } }
}

/** Write a whole JSON answer WITHOUT ending the response: the caller ends it. */
function writeAnswer(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
  headers: Readonly<Record<string, string>> = {},
): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(text)),
    'cache-control': 'no-store',
    ...headers,
  })
  res.write(text)
}

function answer(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
  headers?: Readonly<Record<string, string>>,
): void {
  writeAnswer(res, status, body, headers)
  res.end()
}

/** Whether the caller may read the row: an administrator always, else the row's policy. */
export function mayRead(row: Pick<ArtifactRow, 'read'>, caller: CapCaller): boolean {
  if (caller.isAdmin) return true
  if (row.read.kind === 'signed-in') return true
  return row.read.userIds.includes(caller.userId)
}

function segmentsOf(url: string | undefined): readonly string[] {
  const [path = ''] = (url ?? '').split('?')
  return path.split('/').filter((part) => part.length > 0)
}

export interface ArtifactPlane {
  /** `/addon/artifacts/a/…`: ids, for a signed-in reader, and the upload route. */
  readonly handler: DataPlaneHandler
  /** `/addon/artifacts/t/<ticket>`: a minted link, no session. */
  readonly linkHandler: DataPlaneHandler
}

export function createArtifactPlaneHandler(deps: ArtifactPlaneDeps): DataPlaneHandler {
  return createArtifactPlane(deps).handler
}

export function createArtifactPlane(deps: ArtifactPlaneDeps): ArtifactPlane {
  const resizer = deps.resizer ?? new MediaResizer()
  const stallMs = deps.stallMs ?? PEER_BYTES_STALL_MS
  const unknown = (req: IncomingMessage, res: ServerResponse, why: string, id: string): void => {
    deps.logger.info('artifact read refused', {
      ...deviceTagsOf(req),
      meta: { why, id: ARTIFACT_ID_PATTERN.test(id) ? id : '(malformed)' },
    })
    answer(res, 404, { reason: 'unknown' })
  }

  const serve = async (req: IncomingMessage, res: ServerResponse, id: string): Promise<void> => {
    const caller = callerOfRequest(req)
    if (caller === null) return unknown(req, res, 'no-caller', id)
    if (!ARTIFACT_ID_PATTERN.test(id)) return unknown(req, res, 'malformed-id', id)
    let row = await deps.service.describe(id)
    if (row === null) {
      const reserved = await deps.service.reservations.find(id)
      if (reserved === null) return unknown(req, res, 'no-such-artifact', id)
      if (!mayRead(reserved, caller)) return unknown(req, res, 'not-allowed', id)
      const standing = deps.service.reservations.standingOf(reserved)
      if (standing.state !== 'filled') return answerReserved(req, res, reserved, standing)
      // The body arrived between the two reads, or it did and is deleted since.
      row = await deps.service.describe(id)
      if (row === null) return unknown(req, res, 'no-such-artifact', id)
    }
    if (!mayRead(row, caller)) return unknown(req, res, 'not-allowed', id)
    return deliver(req, res, row, {
      cacheControl: ARTIFACT_CACHE_CONTROL,
      etag: `"${id}"`,
    })
  }

  const refuseWidth = (
    req: IncomingMessage,
    res: ServerResponse,
    row: Pick<ArtifactRow, 'id' | 'deviceId'>,
  ): void => {
    deps.logger.info('artifact read refused', {
      ...logTags(req, row),
      meta: { why: 'invalid-width', id: row.id },
    })
    answer(res, 400, { reason: 'invalid-width' })
  }

  /** A body that is not there yet, or that nobody waits for any more; a width changes neither. */
  const answerReserved = (
    req: IncomingMessage,
    res: ServerResponse,
    reserved: ArtifactReservation,
    standing: Exclude<ReservationStanding, { readonly state: 'filled' }>,
  ): void => {
    if (parseWidth(req.url).kind === 'invalid') return refuseWidth(req, res, reserved)
    deps.logger.info('artifact read before its body', {
      ...logTags(req, reserved),
      meta: { id: reserved.id, state: standing.state },
    })
    if (standing.state === 'gone') return answer(res, 410, { state: 'gone', reason: 'not-made' })
    const { readyAtMs, giveUpAtMs } = standing
    answer(res, 425, { state: 'making', readyAtMs, giveUpAtMs }, { 'retry-after': '1' })
  }

  const logTags = (
    req: IncomingMessage,
    row: Pick<ArtifactRow, 'deviceId'>,
  ): { readonly tags?: { readonly deviceId: number } } =>
    row.deviceId !== undefined ? { tags: { deviceId: row.deviceId } } : deviceTagsOf(req)

  const deliver = async (
    req: IncomingMessage,
    res: ServerResponse,
    row: ArtifactRow,
    delivery: Delivery,
  ): Promise<void> => {
    const id = row.id
    const width = parseWidth(req.url)
    if (width.kind === 'invalid') return refuseWidth(req, res, row)
    const resized = width.kind === 'width' && isResizableArtifactMime(row.mime) ? width.px : null
    const etag =
      delivery.etag === null
        ? null
        : resized === null
          ? delivery.etag
          : `"${id}@${String(resized)}"`
    if (etag !== null && header(req, 'if-none-match') === etag) {
      res.writeHead(304, { etag, 'cache-control': delivery.cacheControl })
      res.end()
      return
    }
    const head = req.method === 'HEAD'
    const base = {
      'content-type': row.mime,
      ...(etag !== null ? { etag } : {}),
      'cache-control': delivery.cacheControl,
      'x-content-type-options': 'nosniff',
      'accept-ranges': 'bytes',
    }
    // Every GET that streams body bytes spends one use, a Range or not; a HEAD never does.
    const refuseSpent = async (): Promise<boolean> => {
      if (delivery.begin === undefined || head) return false
      return !(await delivery.begin())
    }

    // A still or a GIF at a width, and any `config` body: held in memory (bounded by its mime).
    if (resized !== null || row.placement !== 'media') {
      const whole =
        row.placement === 'media'
          ? await deps.service.readRowBytes(row)
          : await deps.service.readBytes(id)
      if (whole === null) {
        deps.logger.warn('artifact bytes gone: the row outlived its body', {
          ...logTags(req, row),
          meta: { id },
        })
        return unknown(req, res, 'bytes-gone', id)
      }
      let bytes = whole
      let mime: string = row.mime
      if (resized !== null) {
        const derived = await resizer.derive(id, whole, row.mime, resized)
        if (derived.kind === 'resized') {
          bytes = derived.media.bytes
          mime = derived.media.mime
        } else if (derived.kind === 'failed') {
          deps.logger.warn('artifact resize failed, the original is served', {
            ...logTags(req, row),
            meta: { id, width: resized, error: derived.error },
          })
        }
      }
      const range = parseByteRange(header(req, 'range') ?? undefined, bytes.length)
      if (range === 'unsatisfiable') {
        res.writeHead(416, { 'content-range': `bytes */${String(bytes.length)}` })
        res.end()
        return
      }
      if (await refuseSpent()) return unknown(req, res, 'link-spent', id)
      const headers = { ...base, 'content-type': mime }
      if (range === null) {
        res.writeHead(200, { ...headers, 'content-length': String(bytes.length) })
        res.end(head ? undefined : bytes)
      } else {
        const slice = bytes.subarray(range.start, range.end + 1)
        res.writeHead(206, {
          ...headers,
          'content-length': String(slice.length),
          'content-range': `bytes ${String(range.start)}-${String(range.end)}/${String(bytes.length)}`,
        })
        res.end(head ? undefined : slice)
      }
      deps.logger.info('artifact served', {
        ...logTags(req, row),
        meta: { id, bytes: bytes.length, ...(resized !== null ? { width: resized } : {}), head },
      })
      return
    }

    // A `media` body: streamed from the file, at the pace the reader takes it.
    const size = await deps.service.mediaSize(row)
    if (size === null) {
      deps.logger.warn('artifact bytes gone: the row outlived its body', {
        ...logTags(req, row),
        meta: { id },
      })
      return unknown(req, res, 'bytes-gone', id)
    }
    const range = parseByteRange(header(req, 'range') ?? undefined, size)
    if (range === 'unsatisfiable') {
      deps.logger.info('artifact read refused', {
        ...logTags(req, row),
        meta: { why: 'range-unsatisfiable', id, size },
      })
      res.writeHead(416, { 'content-range': `bytes */${String(size)}` })
      res.end()
      return
    }
    const first = range?.start ?? 0
    const last = range?.end ?? size - 1
    const length = last - first + 1
    const status = range === null ? 200 : 206
    const headers = {
      ...base,
      'content-length': String(length),
      ...(range === null
        ? {}
        : { 'content-range': `bytes ${String(first)}-${String(last)}/${String(size)}` }),
    }
    if (head) {
      res.writeHead(status, headers)
      res.end()
      deps.logger.info('artifact served', {
        ...logTags(req, row),
        meta: { id, head: true, bytes: length },
      })
      return
    }
    const path = await deps.service.mediaPath(row)
    let stream: ReadStream
    try {
      if (path === null) throw new Error('no path')
      stream = (deps.openFile ?? createReadStream)(path, { start: first, end: last })
      await once(stream, 'open')
    } catch (err: unknown) {
      deps.logger.warn('artifact bytes unreadable', {
        ...logTags(req, row),
        meta: { id, error: err instanceof Error ? err.message : String(err) },
      })
      return unknown(req, res, 'bytes-gone', id)
    }
    // The use is spent only once the file has opened: a body that cannot be read costs nothing.
    if (await refuseSpent()) {
      stream.destroy()
      return unknown(req, res, 'link-spent', id)
    }
    res.writeHead(status, headers)
    await pumpBody({
      stream,
      res,
      stallMs,
      now: () => Date.now(),
      logger: deps.logger,
      label: 'artifact',
      ...(row.deviceId !== undefined ? { deviceId: row.deviceId } : {}),
      declaredBytes: length,
      source: 'file',
      ...(deps.checkEveryMs !== undefined ? { checkEveryMs: deps.checkEveryMs } : {}),
    })
  }

  /**
   * Answer 413 now, then take the rest of the body and drop it, within
   * {@link ARTIFACT_DISCARD_LIMITS}. The answer is written whole but the response is ENDED only
   * when the body is: ending it lets the server close a `Connection: close` request at once,
   * and closing on a sender that is still writing resets the connection, which reaches it
   * before the 413 it has not read yet. A body that ends leaves the connection clean for the
   * next request; only a limit cuts it, and never after the body ended.
   *
   * These limits govern a sender that reaches this listener directly. Behind the hub its proxy
   * closes the connection once the 413 is relayed, and the hub's own limits bound the sender.
   */
  const refuseTooLarge = (req: IncomingMessage, res: ServerResponse, userId: string): void => {
    deps.logger.info('artifact upload refused: body', {
      ...deviceTagsOf(req),
      meta: { userId, reason: 'too-large' },
    })
    writeAnswer(res, 413, { reason: 'too-large' })
    discardRequestBody({
      stream: req,
      limits: deps.discardLimits ?? ARTIFACT_DISCARD_LIMITS,
      ...(deps.startDiscardTimer !== undefined ? { startTimer: deps.startDiscardTimer } : {}),
      onExit: ({ exit, bytes }) => {
        if (exit !== 'closed') res.end()
        if (exit === 'ended') return
        const line = { ...deviceTagsOf(req), meta: { userId, exit, discardedBytes: bytes } }
        if (exit === 'closed') {
          // Not "the sender left": behind the hub this is the proxy, which closes its connection
          // here as soon as it has relayed the 413 and takes the rest from the sender itself.
          deps.logger.info(
            'artifact upload refused: the connection closed before the body ended',
            line,
          )
          return
        }
        deps.logger.warn(
          'artifact upload cut: the refused body did not end within the limits',
          line,
        )
        req.destroy()
      },
    })
  }

  const upload = async (
    req: IncomingMessage,
    res: ServerResponse,
    ticketId: string,
  ): Promise<void> => {
    const caller = callerOfRequest(req)
    if (caller === null) return answer(res, 401, { reason: 'no-caller' })
    if (header(req, CALLER_DEVICE_BINDING_HEADER) !== null) {
      deps.logger.warn('artifact upload refused: a device credential only reads', {
        ...deviceTagsOf(req),
        meta: { userId: caller.userId },
      })
      return answer(res, 403, { reason: 'device-credential-reads-only' })
    }
    const ticket = deps.tickets.take(ticketId)
    if (ticket === null || ticket.userId !== caller.userId) {
      deps.logger.info('artifact upload refused: ticket', {
        ...deviceTagsOf(req),
        meta: { userId: caller.userId, why: ticket === null ? 'unknown-or-spent' : 'not-yours' },
      })
      return answer(res, 403, { reason: 'ticket-refused' })
    }
    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > ARTIFACT_MAX_BYTES) {
      return refuseTooLarge(req, res, caller.userId)
    }
    const body = await readCapped(req, 'drain')
    if (body === null) return refuseTooLarge(req, res, caller.userId)
    const image = await normalizeImage(body)
    if (!image.ok) {
      deps.logger.info('artifact upload refused: body', {
        ...deviceTagsOf(req),
        meta: { userId: caller.userId, reason: image.reason },
      })
      return answer(res, image.reason === 'too-large' ? 413 : 400, { reason: image.reason })
    }
    const stored = await deps.service.store({
      owner: ticket.owner,
      read: ticket.read,
      actor: { userId: caller.userId, isAdmin: caller.isAdmin },
      image: image.image,
    })
    if (!stored.ok) return answer(res, 409, { reason: stored.reason })
    answer(res, 200, {
      id: stored.artifact.id,
      mime: stored.artifact.mime,
      sizeBytes: stored.artifact.sizeBytes,
      width: stored.artifact.width,
      height: stored.artifact.height,
    })
  }

  const link = async (req: IncomingMessage, res: ServerResponse, ticket: string): Promise<void> => {
    const row = await deps.service.resolveLink(ticket, false)
    if (row === null) return unknown(req, res, 'unknown-link', '(link)')
    return deliver(req, res, row, {
      cacheControl: 'private, no-store',
      etag: null,
      begin: async () => (await deps.service.resolveLink(ticket, true)) !== null,
    })
  }

  const linkHandler: DataPlaneHandler = async (req, res) => {
    try {
      const parts = segmentsOf(req.url)
      const [first] = parts
      if (
        (req.method === 'GET' || req.method === 'HEAD') &&
        first !== undefined &&
        parts.length === 1
      ) {
        return await link(req, res, first)
      }
      return unknown(req, res, 'bad-path', '(link)')
    } catch (err: unknown) {
      deps.logger.warn('artifact link plane failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      if (!res.headersSent) answer(res, 503, { reason: 'unavailable' })
    }
  }

  const handler: DataPlaneHandler = async (req, res) => {
    try {
      const parts = segmentsOf(req.url)
      const [first, second] = parts
      if (
        (req.method === 'GET' || req.method === 'HEAD') &&
        first !== undefined &&
        parts.length === 1
      ) {
        return await serve(req, res, first)
      }
      if (
        req.method === 'PUT' &&
        first === ARTIFACT_UPLOAD_SEGMENT &&
        second !== undefined &&
        parts.length === 2
      ) {
        return await upload(req, res, second)
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        return unknown(req, res, 'bad-path', first ?? '')
      }
      answer(res, req.method === 'PUT' ? 404 : 405, { reason: 'unknown' })
    } catch (err: unknown) {
      deps.logger.warn('artifact plane failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      if (!res.headersSent) answer(res, 503, { reason: 'unavailable' })
    }
  }
  return { handler, linkHandler }
}
