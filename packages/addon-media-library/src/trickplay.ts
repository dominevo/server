import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { IScopedLogger, MediaTrickplay } from '@dominevo/types'
import { z } from 'zod'
import { type AnalysisLane, type BacklogGate, LaneQueue } from './analysis-lanes.js'
import type { AuditWriter } from './audit-ledger.js'

/** One thumbnail every this many seconds of the film. */
export const TRICKPLAY_INTERVAL_SEC = 10
/** Each thumbnail is this wide; the height follows the picture's shape. */
export const TRICKPLAY_TILE_WIDTH = 320
export const TRICKPLAY_COLUMNS = 10
export const TRICKPLAY_ROWS = 10
const TILES_PER_SHEET = TRICKPLAY_COLUMNS * TRICKPLAY_ROWS
/** Anything shorter than this has nothing worth scrubbing. */
export const TRICKPLAY_MIN_DURATION_SEC = 30
/** A failed run is tried again after this long, at most this many times in all. */
export const TRICKPLAY_RETRY_MS = 6 * 60 * 60 * 1000
export const TRICKPLAY_MAX_ATTEMPTS = 3
const GENERATE_TIMEOUT_MS = 60 * 60 * 1000
const INDEX_NAME = 'index.vtt'

/** The names a client may ask for inside one item's trickplay folder. */
export const TRICKPLAY_FILE_NAME = /^(?:index\.vtt|sprite-\d{1,4}\.jpg)$/

/** What the cache needs to know about one catalogued file. A fact the probe could not read is `null`, never `0`. */
export interface TrickplaySource {
  readonly itemId: string
  readonly path: string
  readonly sizeBytes: number
  readonly mtimeMs: number
  readonly durationMs: number | null
  readonly width: number | null
  readonly height: number | null
}

export interface TrickplayJob {
  readonly inputPath: string
  readonly outDir: string
  readonly tileHeight: number
}

/** The swappable door: ffmpeg in production, a writer of fake sprites in a spec. */
export type TrickplayGenerator = (job: TrickplayJob) => Promise<void>

export interface TrickplayDeps {
  readonly cacheDir: string
  readonly generate: TrickplayGenerator
  readonly enabled: () => boolean
  /** `false` when the file is no longer inside the library roots (checked right before ffmpeg reads it). */
  readonly inRoots: (path: string) => Promise<boolean>
  readonly logger: IScopedLogger
  /** Decides when BACKLOG files may start; absent means always. */
  readonly gate?: BacklogGate
  readonly now: () => number
  /** The audit record: one row per generated, skipped or failed file. */
  readonly audit?: AuditWriter
}

const FailureSchema = z.object({
  at: z.number(),
  attempts: z.number().int(),
  reason: z.string(),
})
type Failure = z.infer<typeof FailureSchema>

/** The height of one tile for a picture of this shape; even, as the encoder wants. */
export function tileHeightOf(width: number, height: number): number {
  return Math.max(2, Math.round((TRICKPLAY_TILE_WIDTH * height) / width / 2) * 2)
}

/** The ffmpeg arguments: one frame per interval, scaled, tiled into sheets of the grid, one JPEG per sheet. */
export function trickplayArgs(job: TrickplayJob): string[] {
  return [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-threads',
    '1',
    '-i',
    `file:${job.inputPath}`,
    '-an',
    '-sn',
    '-vf',
    `fps=1/${TRICKPLAY_INTERVAL_SEC},scale=${TRICKPLAY_TILE_WIDTH}:${job.tileHeight},tile=${TRICKPLAY_COLUMNS}x${TRICKPLAY_ROWS}`,
    '-q:v',
    '6',
    '-start_number',
    '0',
    join(job.outDir, 'sprite-%d.jpg'),
  ]
}

/** ffmpeg at the lowest priority (`nice`, where there is one), so a scrub image never takes a stream's CPU. */
export function createFfmpegTrickplayGenerator(binaryPath: string): TrickplayGenerator {
  return (job) =>
    new Promise((done, reject) => {
      const args = trickplayArgs(job)
      const [command, argv] =
        process.platform === 'win32'
          ? [binaryPath, args]
          : ['nice', ['-n', '19', binaryPath, ...args]]
      execFile(
        command,
        argv,
        {
          timeout: GENERATE_TIMEOUT_MS,
          maxBuffer: 1024 * 1024,
          encoding: 'utf8',
        },
        (error, _stdout, stderr) => {
          if (error === null) done()
          else
            reject(
              new Error(
                error.killed === true ? 'ffmpeg timed out' : stderr.slice(0, 300) || error.message,
              ),
            )
        },
      )
    })
}

function timestamp(seconds: number): string {
  const totalMs = Math.round(seconds * 1000)
  const pad = (value: number, width: number): string => String(value).padStart(width, '0')
  return `${pad(Math.floor(totalMs / 3_600_000), 2)}:${pad(Math.floor(totalMs / 60_000) % 60, 2)}:${pad(Math.floor(totalMs / 1000) % 60, 2)}.${pad(totalMs % 1000, 3)}`
}

/** The WebVTT index: one cue per interval, each pointing at its tile as `sprite-N.jpg#xywh=x,y,w,h`. */
export function buildTrickplayVtt(durationSec: number, tileHeight: number): string {
  const frames = Math.ceil(durationSec / TRICKPLAY_INTERVAL_SEC)
  const lines = ['WEBVTT', '']
  for (let index = 0; index < frames; index += 1) {
    const slot = index % TILES_PER_SHEET
    const x = (slot % TRICKPLAY_COLUMNS) * TRICKPLAY_TILE_WIDTH
    const y = Math.floor(slot / TRICKPLAY_COLUMNS) * tileHeight
    const start = index * TRICKPLAY_INTERVAL_SEC
    const end = Math.min((index + 1) * TRICKPLAY_INTERVAL_SEC, durationSec)
    lines.push(
      `${timestamp(start)} --> ${timestamp(end)}`,
      `sprite-${Math.floor(index / TILES_PER_SHEET)}.jpg#xywh=${x},${y},${TRICKPLAY_TILE_WIDTH},${tileHeight}`,
      '',
    )
  }
  return lines.join('\n')
}

function fingerprintOf(source: TrickplaySource): string {
  return `${source.sizeBytes}-${source.mtimeMs}`
}

/** An item id is `source:kind:key`; the colons become underscores so the folder name is portable. */
export function folderOf(itemId: string): string {
  return itemId.replaceAll(':', '_')
}

/**
 * The trickplay cache: sprite sheets and a WebVTT index per item, under the addon's data dir, keyed by the
 * file's size and mtime (a changed file generates anew). One ffmpeg at a time, in the background.
 */
export class TrickplayService {
  /** Files found outside the library roots: remembered (until restart) so they are not queued again. */
  private readonly outsideRoots = new Set<string>()
  private readonly lanes: LaneQueue<TrickplaySource>

  constructor(private readonly deps: TrickplayDeps) {
    this.lanes = new LaneQueue<TrickplaySource>({
      keyOf: (source) => this.keyOf(source),
      run: (source) => this.generateOne(source),
      onError: (source, error) =>
        deps.logger.warn('trickplay run aborted', {
          tags: { itemId: source.itemId },
          meta: {
            reason: error instanceof Error ? error.message : String(error),
          },
        }),
      gate: deps.gate,
      logger: deps.logger,
    })
  }

  private keyOf(source: TrickplaySource): string {
    return `${source.itemId}\u0000${fingerprintOf(source)}`
  }

  private itemDir(source: TrickplaySource): string {
    return join(this.deps.cacheDir, folderOf(source.itemId))
  }

  private readyDir(source: TrickplaySource): string {
    return join(this.itemDir(source), fingerprintOf(source))
  }

  private failurePath(source: TrickplaySource): string {
    return join(this.itemDir(source), `${fingerprintOf(source)}.failed.json`)
  }

  /** The reason this file cannot have trickplay, or `null` when it can. */
  private skipReason(source: TrickplaySource): string | null {
    if (source.durationMs === null || source.durationMs <= 0) return 'no-duration'
    if (source.durationMs / 1000 < TRICKPLAY_MIN_DURATION_SEC) return 'too-short'
    if (source.width === null || source.height === null || source.width <= 0 || source.height <= 0)
      return 'no-video-size'
    return null
  }

  private async readFailure(source: TrickplaySource): Promise<Failure | null> {
    try {
      return FailureSchema.parse(JSON.parse(await readFile(this.failurePath(source), 'utf8')))
    } catch {
      return null
    }
  }

  private async isReady(source: TrickplaySource): Promise<boolean> {
    try {
      return (await stat(join(this.readyDir(source), INDEX_NAME))).isFile()
    } catch {
      return false
    }
  }

  /**
   * What a client may be told about `source`, and (when nothing is ready) a request for the work: a run
   * is queued unless one is queued already, it failed for good, or it failed too recently to try again.
   */
  async request(
    source: TrickplaySource,
    basePath: string,
    lane: AnalysisLane = 'urgent',
  ): Promise<MediaTrickplay> {
    const tags = { itemId: source.itemId }
    if (!this.deps.enabled()) return { status: 'disabled', path: null }
    if (await this.isReady(source)) return { status: 'ready', path: `${basePath}/${INDEX_NAME}` }
    if (this.outsideRoots.has(this.keyOf(source))) return { status: 'skipped', path: null }
    const skip = this.skipReason(source)
    if (skip !== null) {
      this.deps.logger.debug('trickplay not generated', {
        tags,
        meta: { reason: skip },
      })
      return { status: 'skipped', path: null }
    }
    const failure = await this.readFailure(source)
    if (failure !== null) {
      if (failure.attempts >= TRICKPLAY_MAX_ATTEMPTS) return { status: 'failed', path: null }
      if (this.deps.now() - failure.at < TRICKPLAY_RETRY_MS) return { status: 'failed', path: null }
    }
    this.enqueue(source, lane)
    return { status: 'pending', path: null }
  }

  /** Queue one file; a second request for the same file while it waits or runs changes nothing (a waiting backlog file asked for as urgent moves up). */
  enqueue(source: TrickplaySource, lane: AnalysisLane = 'urgent'): void {
    if (!this.lanes.add(source, lane)) return
    this.deps.logger.debug('trickplay queued', {
      tags: { itemId: source.itemId },
      meta: { lane, waiting: this.lanes.waiting },
    })
  }

  /** Resolves when nothing runs and nothing can start now. */
  settled(): Promise<void> {
    return this.lanes.settled()
  }

  dispose(): void {
    this.lanes.dispose()
  }

  private async generateOne(source: TrickplaySource): Promise<void> {
    const tags = { itemId: source.itemId }
    const { logger } = this.deps
    if (!this.deps.enabled()) {
      logger.info('trickplay skipped', { tags, meta: { reason: 'disabled' } })
      this.note(source, 'skipped', 'disabled')
      return
    }
    if (await this.isReady(source)) return
    const skip = this.skipReason(source)
    if (
      skip !== null ||
      source.width === null ||
      source.height === null ||
      source.durationMs === null
    ) {
      logger.info('trickplay skipped', {
        tags,
        meta: { reason: skip ?? 'no-video-size' },
      })
      this.note(source, 'skipped', skip ?? 'no-video-size')
      return
    }
    const prior = await this.readFailure(source)
    const attempts = (prior?.attempts ?? 0) + 1
    if (!(await this.deps.inRoots(source.path))) {
      this.outsideRoots.add(this.keyOf(source))
      logger.warn('trickplay skipped', {
        tags,
        meta: { reason: 'outside-roots' },
      })
      this.note(source, 'skipped', 'outside-roots')
      return
    }
    const finalDir = this.readyDir(source)
    const workDir = `${finalDir}.work`
    const tileHeight = tileHeightOf(source.width, source.height)
    const startedAt = this.deps.now()
    try {
      await rm(workDir, { recursive: true, force: true })
      await mkdir(workDir, { recursive: true })
      await this.deps.generate({
        inputPath: source.path,
        outDir: workDir,
        tileHeight,
      })
      const sheets = (await readdir(workDir)).filter((name) => /^sprite-\d+\.jpg$/.test(name))
      if (sheets.length === 0) throw new Error('ffmpeg wrote no sprite sheet')
      await writeFile(
        join(workDir, INDEX_NAME),
        buildTrickplayVtt(source.durationMs / 1000, tileHeight),
        'utf8',
      )
      await rm(finalDir, { recursive: true, force: true })
      await rename(workDir, finalDir)
      await rm(this.failurePath(source), { force: true })
      await this.pruneOthers(source)
      logger.info('trickplay generated', {
        tags,
        meta: {
          sheets: sheets.length,
          tileHeight,
          tookMs: this.deps.now() - startedAt,
        },
      })
      this.note(source, 'ok', undefined, { sheets: sheets.length })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      try {
        await rm(workDir, { recursive: true, force: true })
        await mkdir(this.itemDir(source), { recursive: true })
        await writeFile(
          this.failurePath(source),
          JSON.stringify({ at: this.deps.now(), attempts, reason }),
          'utf8',
        )
      } catch (writeError) {
        logger.warn('trickplay failure could not be recorded', {
          tags,
          meta: { error: writeError instanceof Error ? writeError.message : String(writeError) },
        })
      }
      logger.warn('trickplay failed', {
        tags,
        meta: { reason, attempts, retry: attempts < TRICKPLAY_MAX_ATTEMPTS },
      })
      this.note(source, 'failed', reason, { attempts })
    }
  }

  private note(
    source: TrickplaySource,
    outcome: 'ok' | 'skipped' | 'failed',
    reason?: string,
    detail?: Readonly<Record<string, string | number | boolean>>,
  ): void {
    void this.deps.audit?.record({
      action: 'trickplay',
      subject: { kind: 'item', id: source.itemId },
      outcome,
      ...(reason === undefined ? {} : { reason }),
      ...(detail === undefined ? {} : { detail }),
    })
  }

  /** A changed file leaves its old fingerprint behind: drop every other fingerprint of the item. */
  private async pruneOthers(source: TrickplaySource): Promise<void> {
    const keep = fingerprintOf(source)
    for (const name of await readdir(this.itemDir(source))) {
      if (name !== keep && name !== `${keep}.failed.json`) {
        await rm(join(this.itemDir(source), name), {
          recursive: true,
          force: true,
        })
      }
    }
  }

  /** The absolute path of a ready file of `source`'s current fingerprint, or `null` when it is not there. */
  async fileFor(source: TrickplaySource, name: string): Promise<string | null> {
    if (!TRICKPLAY_FILE_NAME.test(name)) return null
    const path = join(this.readyDir(source), name)
    try {
      return (await stat(path)).isFile() ? path : null
    } catch {
      return null
    }
  }
}
