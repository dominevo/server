/**
 * The text of a stream's subtitle renditions, made when a piece is asked for. A piece is one minute
 * of the film: its read is that minute (and a little before, for a line that began there), for every
 * track inside the film at once, so choosing another language reads nothing again. One child at a
 * time, and none before the first request: the picture waits for no text.
 *
 * Times are the film's own, as the fragments of the picture state them.
 */
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  formatWebVtt,
  type IScopedLogger,
  type MediaConversionSource,
  type MediaTranscodeSubtitle,
  parseSubtitleCues,
  type SubtitleCue,
  type SubtitleExtractJob,
  type SubtitleExtractTrack,
  type SubtitleFormat,
} from '@dominevo/types'
import { pieceCount, SUBTITLE_PIECE_SEC } from './playlist.js'
import { NewestFirstReads, ReadDropped } from './subtitle-reads.js'

/** A line shown at the start of a piece may have been written this long before it. */
export const SUBTITLE_LOOKBACK_SEC = 30
/** A subtitle text larger than this is not a subtitle. */
const MAX_TEXT_BYTES = 5 * 1024 * 1024
const HOLD_MS = 20_000
/** Minutes that wait to be read, at most: a player reads a few ahead, not the film. */
export const MAX_WAITING_READS = 4
/** The times of a WebVTT are those of the pictures: both count from the start of the film. */
const TIMESTAMP_MAP = 'X-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000'

export type SubtitleReader = (job: SubtitleExtractJob, signal: AbortSignal) => Promise<void>

/** The subtitle files the person may have now, as the library names them. */
export type SubtitleFiles = NonNullable<
  Extract<MediaConversionSource, { state: 'visible' }>['subtitleFiles']
>

export interface SubtitleRenditionsDeps {
  readonly tracks: readonly MediaTranscodeSubtitle[]
  readonly path: string
  readonly videoStream: number
  readonly durationSec: number
  /** The stream's own folder: what a read writes is deleted as soon as it is read. */
  readonly dir: string
  readonly read: SubtitleReader
  readonly logger: IScopedLogger
  readonly tags: Readonly<Record<string, string>>
  readonly holdMs?: number
}

/** By the index of the track in the film. */
type Minute = ReadonlyMap<number, readonly SubtitleCue[]>

async function cuesOf(path: string, format: SubtitleFormat): Promise<readonly SubtitleCue[]> {
  if ((await stat(path)).size > MAX_TEXT_BYTES) throw new Error('the subtitle text is too large')
  return parseSubtitleCues(await readFile(path, 'utf8'), format)
}

/** What a failure is, without what it was about: a message of the disk carries the full path. */
const errorCode = (error: unknown): string => {
  if (!(error instanceof Error)) return 'unknown'
  return 'code' in error && typeof error.code === 'string' ? error.code : error.name
}

export class SubtitleRenditions {
  private readonly minutes = new NewestFirstReads<Minute>(
    (piece) => this.readMinute(piece),
    MAX_WAITING_READS,
  )
  private readonly files = new Map<string, Promise<readonly SubtitleCue[]>>()
  private readonly abort = new AbortController()

  constructor(private readonly deps: SubtitleRenditionsDeps) {}

  get count(): number {
    return this.deps.tracks.length
  }

  get pieces(): number {
    return pieceCount(this.deps.durationSec)
  }

  /**
   * One piece of one rendition, as WebVTT; `late`: not read, ask again. A read that fails is tried
   * once more; then the piece is empty, because a player that asks for ever would hold the picture
   * back. `files` is asked for each try, and throws when they cannot be listed.
   */
  async piece(
    track: number,
    piece: number,
    files: () => Promise<SubtitleFiles>,
    signal: AbortSignal,
  ): Promise<string | 'late'> {
    const source = this.deps.tracks[track]?.source
    if (source === undefined || this.abort.signal.aborted) return 'late'
    // Aborted once this request has its answer: a read only it waited for is given up.
    const answered = new AbortController()
    const attempt = async (): Promise<readonly SubtitleCue[]> =>
      source.kind === 'file'
        ? this.fileCues(source.id, await files())
        : ((await this.minutes.get(piece, answered.signal)).get(source.stream) ?? [])
    const givenUp = (error: unknown): boolean =>
      error instanceof ReadDropped || this.abort.signal.aborted
    const reading = attempt()
      .catch((error: unknown) => {
        if (givenUp(error)) throw error
        return attempt()
      })
      .catch((error: unknown) => {
        if (givenUp(error)) return null
        this.deps.logger.warn('subtitles not read: the player gets none for this minute', {
          tags: this.deps.tags,
          meta: { track, piece, code: errorCode(error) },
        })
        return []
      })
    let cues: readonly SubtitleCue[] | null
    try {
      cues = await this.within(reading, signal)
    } finally {
      answered.abort()
    }
    if (cues === null) return 'late'
    const fromMs = piece * SUBTITLE_PIECE_SEC * 1000
    const toMs = fromMs + SUBTITLE_PIECE_SEC * 1000
    return formatWebVtt(
      cues.filter((cue) => cue.startMs < toMs && cue.endMs > fromMs),
      [TIMESTAMP_MAP],
    )
  }

  /** The stream sleeps: what waits to be read is given up. */
  sleep(): void {
    this.minutes.drop()
  }

  /** End the child and wait until it is gone: nothing is read after this. */
  async close(): Promise<void> {
    this.abort.abort()
    this.minutes.drop()
    await this.minutes.idle()
  }

  private async fileCues(id: string, files: SubtitleFiles): Promise<readonly SubtitleCue[]> {
    // Asked every time: a file the person may not have any more is not served from memory.
    const file = files.find((candidate) => candidate.id === id)
    if (file === undefined) return []
    let cues = this.files.get(id)
    if (cues === undefined) {
      cues = cuesOf(file.path, file.format)
      this.files.set(id, cues)
      cues.catch(() => this.files.delete(id))
    }
    return cues
  }

  private async readMinute(piece: number): Promise<Minute> {
    this.abort.signal.throwIfAborted()
    const { dir, path, videoStream, durationSec, tracks } = this.deps
    const wanted: readonly SubtitleExtractTrack[] = tracks.flatMap(({ source }) =>
      source.kind === 'embedded'
        ? [
            {
              stream: source.stream,
              format: source.format,
              outputPath: join(dir, `c${String(piece)}-${String(source.stream)}.${source.format}`),
            },
          ]
        : [],
    )
    const from = piece * SUBTITLE_PIECE_SEC
    await mkdir(dir, { recursive: true })
    try {
      await this.deps.read(
        {
          path,
          videoStream,
          fromSec: Math.max(0, from - SUBTITLE_LOOKBACK_SEC),
          // The last one goes a second past the end, so that its last line is in.
          toSec: Math.min(from + SUBTITLE_PIECE_SEC, durationSec + 1),
          tracks: wanted,
        },
        this.abort.signal,
      )
      this.abort.signal.throwIfAborted()
      const read = await Promise.all(
        wanted.map(
          async (track) => [track.stream, await cuesOf(track.outputPath, track.format)] as const,
        ),
      )
      return new Map(read)
    } finally {
      await Promise.all(wanted.map((track) => rm(track.outputPath, { force: true })))
    }
  }

  /** `value`, or `null` when the request was held long enough, or left. */
  private within<T>(value: Promise<T>, signal: AbortSignal): Promise<T | null> {
    if (signal.aborted) return Promise.resolve(null)
    return new Promise((resolve) => {
      const done = (answer: T | null): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', leave)
        resolve(this.abort.signal.aborted ? null : answer)
      }
      const leave = (): void => done(null)
      const timer = setTimeout(leave, this.deps.holdMs ?? HOLD_MS)
      signal.addEventListener('abort', leave, { once: true })
      void value.then(done)
    })
  }
}
