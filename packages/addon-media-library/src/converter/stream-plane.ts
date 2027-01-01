/**
 * What a player reads: `/<token>/index.m3u8`, `init.mp4`, the segments and, for a film with text
 * subtitles, the picture's playlist and the pieces of each rendition. Public, because a
 * player sends no credential of its own: the token in the path is the authority, it lives in memory
 * and dies with its stream. The path is therefore written to no log.
 *
 * A segment that does not exist yet is HELD, then `503`: never `404`, which the hub counts as a
 * failure of whoever asks and which a player takes for the end.
 */
import { type FileHandle, open } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { type DataPlaneHandler, errMsg, type IScopedLogger } from '@dominevo/types'
import { buildSubtitlePlaylist, parseResource, type StreamResource } from './playlist.js'
import type { AccessVerdict } from './access.js'
import type { LiveSession, StreamSessions } from './sessions.js'
import type { SubtitleFiles } from './subtitle-renditions.js'
import { sendBody, sendFile, type SendOutcome } from './write-with-drain.js'

/** Where the hub serves this addon's planes. */
export const HUB_PLANE_BASE = '/addon/media-transcode'
export const STREAM_PLANE_PREFIX = 'stream'
/** A peer that takes nothing for this long is cut. */
export const WRITE_DEADLINE_MS = 30_000
const RETRY_AFTER_SEC = 2

const PLAYLIST_TYPE = 'application/vnd.apple.mpegurl'
const VIDEO_TYPE = 'video/mp4'
const TEXT_TYPE = 'text/vtt; charset=utf-8'

export interface StreamPlaneDeps {
  readonly sessions: StreamSessions
  readonly logger: IScopedLogger
  readonly writeDeadlineMs?: number
}

const headers = (type: string, bytes: number): Record<string, string> => ({
  'Content-Type': type,
  'Content-Length': String(bytes),
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
})

type Allowed = Extract<AccessVerdict, { kind: 'allowed' }>

/** The list of the subtitle files could not be read: not the same as no files. */
class SubtitleListUnread extends Error {
  constructor() {
    super('the subtitle files could not be listed')
    this.name = 'SubtitleListUnread'
  }
}

export function createStreamPlaneHandler(deps: StreamPlaneDeps): DataPlaneHandler {
  const { sessions, logger } = deps
  const deadlineMs = deps.writeDeadlineMs ?? WRITE_DEADLINE_MS

  const refuse = async (
    res: ServerResponse,
    status: 404 | 405 | 503,
    entry: LiveSession | null,
    reason: string,
  ): Promise<void> => {
    logger.debug('stream request refused', {
      ...(entry === null ? {} : { tags: entry.session.tags }),
      meta: { status, reason },
    })
    res.writeHead(status, {
      ...headers('text/plain', 0),
      ...(status === 503 ? { 'Retry-After': String(RETRY_AFTER_SEC) } : {}),
    })
    await sendBody(res, '', deadlineMs)
  }

  const report = ({ session }: LiveSession, outcome: SendOutcome, what: string): void => {
    if (outcome === 'cut')
      logger.warn('stream request cut: the player takes no bytes', {
        tags: session.tags,
        meta: { what, deadlineMs },
      })
    else logger.debug('stream request answered', { tags: session.tags, meta: { what, outcome } })
  }

  /**
   * Whether the stream may be served now, and then what the library said of it; `null`: not, and the
   * refusal is already written.
   */
  const allowed = async (res: ServerResponse, entry: LiveSession): Promise<Allowed | null> => {
    const verdict = await sessions.judge(entry)
    if (verdict.kind === 'unreadable') {
      logger.warn('stream not served: the library did not say who may see it', {
        tags: entry.session.tags,
        meta: { error: verdict.error },
      })
      await refuse(res, 503, entry, 'access-unreadable')
      return null
    }
    if (verdict.kind === 'allowed' && entry.session.state !== 'ended') return verdict
    await refuse(res, 404, entry, 'ended')
    return null
  }

  const servePlaylist = async (
    res: ServerResponse,
    entry: LiveSession,
    text: string | null,
    head: boolean,
  ): Promise<void> => {
    if (text === null) return refuse(res, 404, entry, 'unknown')
    res.writeHead(200, headers(PLAYLIST_TYPE, Buffer.byteLength(text)))
    report(entry, await sendBody(res, head ? '' : text, deadlineMs), 'playlist')
  }

  const subtitlePlaylistOf = ({ session, subtitles }: LiveSession, track: number): string | null =>
    track < subtitles.count ? buildSubtitlePlaylist(track, session.input.plan.durationSec) : null

  const serveCues = async (
    res: ServerResponse,
    entry: LiveSession,
    { track, piece }: Extract<StreamResource, { kind: 'cues' }>,
    access: Allowed,
    head: boolean,
    signal: AbortSignal,
  ): Promise<void> => {
    const { subtitles } = entry
    if (track >= subtitles.count || piece >= subtitles.pieces)
      return refuse(res, 404, entry, 'no-such-piece')
    const woke = sessions.wake(entry)
    if (woke !== 'awake') return refuse(res, 503, entry, woke)
    // A list that failed is asked of the library again, for each try.
    const files = async (): Promise<SubtitleFiles> => {
      if (access.subtitleFiles !== null) return access.subtitleFiles
      const again = await sessions.judge(entry)
      if (again.kind === 'allowed' && again.subtitleFiles !== null) return again.subtitleFiles
      throw new SubtitleListUnread()
    }
    const text = await subtitles.piece(track, piece, files, signal)
    if (signal.aborted) return report(entry, 'closed', 'cues')
    if ((await allowed(res, entry)) === null) return
    if (text === 'late') return refuse(res, 503, entry, 'late')
    res.writeHead(200, headers(TEXT_TYPE, Buffer.byteLength(text)))
    report(entry, await sendBody(res, head ? '' : text, deadlineMs), 'cues')
  }

  const serveSegment = async (
    res: ServerResponse,
    entry: LiveSession,
    index: number,
    head: boolean,
    signal: AbortSignal,
  ): Promise<void> => {
    const { session, conversion } = entry
    if (index >= session.input.plan.segmentStartsSec.length)
      return refuse(res, 404, entry, 'no-such-segment')
    const woke = sessions.wake(entry)
    if (woke !== 'awake') return refuse(res, 503, entry, woke)
    const answer = await conversion.segment(index, signal)
    if (signal.aborted) return report(entry, 'closed', 'segment')
    // It may have been held for longer than an answer about access lasts.
    if ((await allowed(res, entry)) === null) return
    if (answer !== 'ready') return refuse(res, 503, entry, answer)

    let file: FileHandle
    try {
      file = await open(session.store.pathOf(index), 'r')
    } catch (error) {
      // Deleted between the answer and here: the player moved on, or asks again.
      logger.debug('segment gone before it was read', {
        tags: session.tags,
        meta: { error: errMsg(error) },
      })
      return refuse(res, 503, entry, 'deleted')
    }
    try {
      const { size } = await file.stat()
      res.writeHead(200, headers(VIDEO_TYPE, size))
      report(
        entry,
        head ? await sendBody(res, '', deadlineMs) : await sendFile(res, file, size, deadlineMs),
        'segment',
      )
    } finally {
      await file.close()
    }
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const head = req.method === 'HEAD'
    if (req.method !== 'GET' && !head) return refuse(res, 405, null, 'method')
    const [path = ''] = (req.url ?? '').split('?')
    const [token = '', name = '', ...rest] = path.replace(/^\//, '').split('/')
    const entry = sessions.byToken(token)
    const resource = rest.length === 0 ? parseResource(name) : null
    if (entry === null || resource === null) return refuse(res, 404, entry, 'unknown')

    const gone = new AbortController()
    const leave = (): void => gone.abort()
    res.once('close', leave)
    try {
      const access = await allowed(res, entry)
      if (access === null) return
      const { session, conversion } = entry
      if (resource.kind === 'segment')
        return await serveSegment(res, entry, resource.index, head, gone.signal)
      if (resource.kind === 'cues')
        return await serveCues(res, entry, resource, access, head, gone.signal)
      if (resource.kind === 'playlist')
        return await servePlaylist(res, entry, session.playlist, head)
      if (resource.kind === 'video')
        return await servePlaylist(res, entry, session.videoPlaylist, head)
      if (resource.kind === 'subtitle-playlist')
        return await servePlaylist(res, entry, subtitlePlaylistOf(entry, resource.track), head)
      const woke = sessions.wake(entry)
      if (woke !== 'awake') return await refuse(res, 503, entry, woke)
      const init = await conversion.init(gone.signal)
      if (gone.signal.aborted) return report(entry, 'closed', 'init')
      if ((await allowed(res, entry)) === null) return
      if (init === null) return await refuse(res, 503, entry, 'late')
      res.writeHead(200, headers(VIDEO_TYPE, init.length))
      report(entry, await sendBody(res, head ? '' : init, deadlineMs), 'init')
    } finally {
      res.off('close', leave)
    }
  }
}
