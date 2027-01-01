/**
 * The files of a ready copy, each behind a ticket of its own. The small ones (subtitles, cover,
 * details) are written down first: every address names finished bytes of a known length.
 */
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import {
  type IMediaLibraryProvider,
  type MediaOfflineFile,
  type MediaOfflineFileKind,
  toWebVtt,
} from '@dominevo/types'
import { CONTENT_TYPES } from '../file-plane.js'
import { resolveItemText } from '../item-text.js'
import { HUB_PLANE_BASE } from '../library-store.js'
import { offeredSubtitles } from './choices.js'
import { COPY_KEPT_MS, failCopy, type OfflineContext, standingsOf } from './context.js'
import { filmOf } from './copies.js'
import type { CopyRow, TicketRow } from './repo.js'

export const OFFLINE_PLANE_PREFIX = 'offline'
/** How long the address of a file works. */
export const TICKET_MS = 24 * 60 * 60_000
/** Addresses of one file and device kept while no body is sent for them. */
const TICKETS_IDLE_KEPT = 3
/** And in all: past this the oldest goes, in use or not. */
const TICKETS_MAX = 8

export const ticketHash = (ticket: string): string =>
  createHash('sha256').update(ticket).digest('hex')

interface PackageFile {
  readonly fileId: string
  readonly kind: MediaOfflineFileKind
  readonly name: string
  /** `null`: the film itself. */
  readonly path: string | null
  readonly size: number
  readonly mtimeMs: number
  readonly contentType: string
  readonly language: string | null
  readonly forced: boolean | null
}

const etagOf = (copyId: string, file: PackageFile): string => {
  const said = [copyId, file.fileId, file.size, file.mtimeMs]
  return `"${createHash('sha256').update(JSON.stringify(said)).digest('hex').slice(0, 32)}"`
}

/** Write `bytes` under the name of their digest: the same bytes are the same file, untouched. */
async function keep(
  ctx: OfflineContext,
  copyId: string,
  bytes: Uint8Array,
): Promise<{ readonly path: string; readonly size: number; readonly mtimeMs: number }> {
  const folder = join(ctx.dir, copyId)
  const path = join(folder, createHash('sha256').update(bytes).digest('hex'))
  const held = await stat(path).catch(() => null)
  if (held === null) {
    await mkdir(folder, { recursive: true })
    const part = `${path}.${randomBytes(6).toString('hex')}.part`
    await writeFile(part, bytes)
    await rename(part, path)
  }
  const found = await stat(path)
  return { path, size: found.size, mtimeMs: Math.trunc(found.mtimeMs) }
}

async function detailsOf(
  ctx: OfflineContext,
  userId: string,
  copy: CopyRow,
  language: string | undefined,
): Promise<Uint8Array | null> {
  const item = await ctx.item(userId, copy.itemId)
  if (item === undefined) return null
  const series = item.parentId === null ? undefined : await ctx.item(userId, item.parentId)
  const title = (row: typeof item) => resolveItemText(row, language, ctx.serverLanguage()).title
  const details = {
    itemId: item.id,
    kind: item.kind,
    title: title(item),
    seriesTitle: series === undefined ? null : title(series),
    year: item.year,
    seasonNumber: item.seasonNumber,
    episodeNumber: item.episodeNumber,
    durationMs: copy.plan.durationSec === null ? null : Math.round(copy.plan.durationSec * 1000),
    resume: await ctx.resume(userId, copy.itemId),
  }
  return Buffer.from(JSON.stringify(details), 'utf8')
}

/** Of the earlier addresses of one file, those a new one pushes out. */
function pushedOut(ctx: OfflineContext, earlier: readonly TicketRow[]): TicketRow[] {
  const newest = earlier.toSorted((a, b) => b.createdAt - a.createdAt)
  const idle = newest.filter((row) => !ctx.sending.has(row.id))
  const spare = new Set(idle.slice(0, TICKETS_IDLE_KEPT - 1))
  const kept = new Set(
    newest.filter((row) => ctx.sending.has(row.id) || spare.has(row)).slice(0, TICKETS_MAX - 1),
  )
  return newest.filter((row) => !kept.has(row))
}

export function createOfflineOpener(
  ctx: OfflineContext,
): Pick<IMediaLibraryProvider, 'openOfflineCopy'> {
  return {
    openOfflineCopy: async ({ copyId, clientId, language, caller }) => {
      const { userId } = caller
      const held = (await ctx.repo.holdersOf(copyId)).find(
        (row) => row.userId === userId && row.clientId === clientId && row.droppedAt === null,
      )
      const copy = held ? await ctx.repo.copy(copyId) : null
      if (copy === null || copy.state !== 'open') return null
      const tags = { itemId: copy.itemId, copyId }
      const found = await filmOf(ctx, userId, copy.itemId)
      if (found === null) return null
      if (found.version.size !== copy.size || found.version.mtimeMs !== copy.mtimeMs) {
        await failCopy(ctx, copy, 'source-changed')
        return null
      }
      const [standing] = await standingsOf(ctx, [copy])
      if (standing === undefined || standing.state !== 'ready') return null
      const { job } = standing

      const files: PackageFile[] = []
      const plain = { language: null, forced: null }
      if (copy.plan.video === null) {
        const extension = extname(found.path).toLowerCase()
        files.push({
          fileId: 'video',
          kind: 'video',
          name: `video${extension}`,
          path: null,
          ...found.version,
          contentType: CONTENT_TYPES.get(extension) ?? 'application/octet-stream',
          ...plain,
        })
      } else {
        const made = job?.video ?? null
        const version = made === null ? null : await ctx.stat(made.path)
        if (made === null || version === null) return null
        files.push({
          fileId: 'video',
          kind: 'video',
          name: 'video.mp4',
          path: made.path,
          ...version,
          contentType: 'video/mp4',
          ...plain,
        })
      }

      const beside = await ctx.subtitleFiles(userId, copy.itemId)
      const offered = offeredSubtitles(found.film, beside)
      for (const id of copy.subtitles) {
        const subtitle = offered.find((candidate) => candidate.id === id)
        let text: string | null = null
        if (subtitle?.source.kind === 'file') {
          const { id: fileId } = subtitle.source
          const file = beside.find((candidate) => candidate.id === fileId)
          if (file !== undefined) text = toWebVtt(await readFile(file.path, 'utf8'), file.format)
        } else if (subtitle?.source.kind === 'track') {
          const { stream } = subtitle.source
          const made = job?.subtitles.find((candidate) => candidate.stream === stream)
          if (made !== undefined) text = await readFile(made.path, 'utf8')
        }
        if (subtitle === undefined || text === null) {
          ctx.logger.warn('a chosen subtitle is not there any more', {
            tags,
            meta: { subtitle: id },
          })
          continue
        }
        files.push({
          fileId: id,
          kind: 'subtitle',
          name: `${id}.vtt`,
          ...(await keep(ctx, copyId, Buffer.from(text, 'utf8'))),
          contentType: 'text/vtt; charset=utf-8',
          language: subtitle.language,
          forced: subtitle.forced,
        })
      }

      const cover = await ctx.cover(userId, copy.itemId)
      if (cover !== null)
        files.push({
          fileId: 'cover',
          kind: 'cover',
          name: 'cover',
          ...(await keep(ctx, copyId, cover.bytes)),
          contentType: cover.contentType,
          ...plain,
        })
      const details = await detailsOf(ctx, userId, copy, language)
      if (details === null) return null
      files.push({
        fileId: 'details',
        kind: 'details',
        name: 'details.json',
        ...(await keep(ctx, copyId, details)),
        contentType: 'application/json; charset=utf-8',
        ...plain,
      })

      const now = ctx.now()
      // This device used its copies now.
      if (held !== undefined) await ctx.repo.putHolder({ ...held, askedAt: now })
      // Never longer than the copy itself is kept.
      const keptUntil = Math.max(copy.readyAt ?? now, copy.askedAt) + COPY_KEPT_MS
      const expiresAt = Math.min(now + TICKET_MS, keptUntil)
      const earlier = (await ctx.repo.ticketsOf(copyId)).filter(
        (row) => row.userId === userId && row.clientId === clientId,
      )
      const answered: MediaOfflineFile[] = []
      for (const file of files) {
        const ticket = randomBytes(32).toString('base64url')
        const etag = etagOf(copyId, file)
        const { fileId, kind, name, size, contentType } = file
        await ctx.repo.putTicket({
          id: ticketHash(ticket),
          copyId,
          itemId: copy.itemId,
          fileId,
          userId,
          clientId,
          path: file.path,
          size,
          mtimeMs: file.mtimeMs,
          etag,
          contentType,
          createdAt: now,
          expiresAt,
        })
        for (const row of pushedOut(
          ctx,
          earlier.filter((row) => row.fileId === fileId),
        ))
          await ctx.repo.dropTickets({ id: row.id })
        answered.push({
          fileId,
          kind,
          name,
          url: `${HUB_PLANE_BASE}/${OFFLINE_PLANE_PREFIX}/${ticket}/${encodeURIComponent(name)}`,
          sizeBytes: size,
          contentType,
          etag,
          language: file.language,
          forced: file.forced,
        })
      }
      ctx.logger.info('offline copy opened', { tags, meta: { files: answered.length } })
      return { copyId, files: answered, expiresAt }
    },
  }
}
