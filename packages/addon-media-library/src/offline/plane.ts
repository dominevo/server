/**
 * The PUBLIC `offline` plane: `GET|HEAD /<ticket>/<name>`. The ticket names one file for one person
 * and device; the right to Media, the hidden titles and the age limit are judged again on every
 * request and while a body is sent. No line of log carries a ticket or a path.
 */
import { stat } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { DEFAULT_RECHECK_MS, DEFAULT_STALL_MS, parseRange, pump } from '../file-plane.js'
import type { PlaneHandler } from '../plane-access.js'
import { codeOf, failCopy, type OfflineContext } from './context.js'
import { ticketHash } from './open.js'
import type { TicketRow } from './repo.js'

export interface OfflinePlaneDeps {
  readonly ctx: OfflineContext
  /** A body of this item is being sent; the answer is called when it ends. */
  readonly onSending?: (itemId: string) => () => void
  readonly recheckMs?: number
  readonly stallMs?: number
}

const TICKET = /^\/([A-Za-z0-9_-]{43})(?:\/[^/]*)?$/

function reply(res: ServerResponse, status: number, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Length': 0, 'Referrer-Policy': 'no-referrer', ...extra })
  res.end()
}

export function createOfflinePlaneHandler(deps: OfflinePlaneDeps): PlaneHandler {
  const { ctx } = deps
  const stallMs = deps.stallMs ?? DEFAULT_STALL_MS
  const recheckMs = deps.recheckMs ?? DEFAULT_RECHECK_MS

  const allowed = async (ticket: TicketRow, parentId: string | null): Promise<boolean> =>
    (await ctx.mayUseMedia(ticket.userId)) &&
    (await ctx.refusal(ticket.userId, ticket.itemId, parentId)) === null

  const serve: PlaneHandler = async (req, res) => {
    const method = req.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') return reply(res, 405, { Allow: 'GET, HEAD' })
    const token = TICKET.exec((req.url ?? '/').split('?')[0] ?? '')?.[1]
    const ticket = token === undefined ? null : await ctx.repo.ticket(ticketHash(token))
    if (ticket === null || ticket.expiresAt <= ctx.now()) {
      ctx.logger.info('offline file refused', { meta: { reason: 'bad-or-expired' } })
      return reply(res, 403)
    }
    const tags = { itemId: ticket.itemId, copyId: ticket.copyId }
    const refuse = (status: number, reason: string, extra?: Record<string, string>): void => {
      ctx.logger.info('offline file refused', {
        tags,
        meta: { reason, status, fileId: ticket.fileId },
      })
      reply(res, status, extra)
    }

    const copy = await ctx.repo.copy(ticket.copyId)
    if (copy === null || copy.state === 'expired') return refuse(404, 'gone')
    if (copy.state === 'failed')
      return refuse(copy.failure === 'source-changed' ? 412 : 404, 'failed')
    let filmPath: string | null
    try {
      if (!(await allowed(ticket, copy.parentId))) return refuse(404, 'not-allowed')
      const film = await ctx.file(ticket.userId, ticket.itemId)
      filmPath = film === null ? null : await ctx.servable(film.path)
    } catch (error) {
      ctx.logger.warn('offline file refused: what this person may see cannot be read', {
        tags,
        meta: { code: codeOf(error) },
      })
      return reply(res, 503, { 'Retry-After': '5' })
    }
    const version = filmPath === null ? null : await ctx.stat(filmPath)
    if (filmPath === null || version === null) return refuse(404, 'source-gone')
    if (version.size !== copy.size || version.mtimeMs !== copy.mtimeMs) {
      await failCopy(ctx, copy, 'source-changed')
      return refuse(412, 'source-changed')
    }

    const path = ticket.path ?? filmPath
    const found = await stat(path).catch(() => null)
    if (found === null) return refuse(404, 'file-gone')
    if (found.size !== ticket.size || Math.trunc(found.mtimeMs) !== ticket.mtimeMs)
      return refuse(412, 'file-changed')

    const { size } = ticket
    const ifRange = req.headers['if-range']
    // Other bytes than the ones the phone has: the whole file, from the start.
    const asked = ifRange === undefined || ifRange === ticket.etag ? req.headers.range : undefined
    const range = parseRange(asked, size)
    if (range.kind === 'unsatisfiable')
      return refuse(416, 'range', { 'Content-Range': `bytes */${String(size)}` })
    const start = range.kind === 'range' ? range.start : 0
    const end = range.kind === 'range' ? range.end : size - 1
    const status = range.kind === 'range' ? 206 : 200
    res.writeHead(status, {
      'Accept-Ranges': 'bytes',
      'Content-Type': ticket.contentType,
      'Content-Length': size === 0 ? 0 : end - start + 1,
      ETag: ticket.etag,
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      ...(range.kind === 'range'
        ? { 'Content-Range': `bytes ${String(start)}-${String(end)}/${String(size)}` }
        : {}),
    })
    if (method === 'HEAD' || size === 0) {
      res.end()
      return
    }
    const sentAll = deps.onSending?.(ticket.itemId)
    ctx.sending.set(ticket.id, (ctx.sending.get(ticket.id) ?? 0) + 1)
    const { exit, sent } = await pump(path, start, end, res, stallMs, {
      everyMs: recheckMs,
      // A dropped copy, a withdrawn ticket and an expired one stop a download under way too.
      hidden: async () =>
        (await ctx.repo.ticket(ticket.id)) === null ||
        ticket.expiresAt <= ctx.now() ||
        !(await allowed(ticket, copy.parentId)),
    }).finally(() => {
      const left = (ctx.sending.get(ticket.id) ?? 1) - 1
      if (left > 0) ctx.sending.set(ticket.id, left)
      else ctx.sending.delete(ticket.id)
      sentAll?.()
    })
    const line = { tags, meta: { status, fileId: ticket.fileId, start, end, sent, exit } }
    if (exit === 'finished') ctx.logger.debug('offline file served', line)
    else ctx.logger.info(`offline file ended early: ${exit}`, line)
  }

  return async (req, res) => {
    try {
      await serve(req, res)
    } catch (error) {
      ctx.logger.warn('offline file not served', { meta: { code: codeOf(error) } })
      if (res.headersSent) res.destroy()
      else reply(res, 503, { 'Retry-After': '5' })
    }
  }
}
