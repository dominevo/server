/** A library with real files, the real store over real SQLite, and the offline plane on a socket. */
import { mkdirSync, realpathSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import type { MediaOfflineJob, MediaOfflinePlan } from '@dominevo/types'
import { LibraryStore } from '../library-store.js'
import { createMediaOffline, type MediaOffline } from '../offline/index.js'
import { FILES, ITEMS } from '../rows.js'
import { resolveServable } from '../servable.js'
import { fileVersionOf } from '../stream-session.js'
import { servableSubtitleFiles } from '../stream-subtitles.js'
import { openRealDb, type RealDb, type RecordingLogger, recordingLogger } from './helpers.js'
import { asDb, itemRow } from './plex-fixtures.js'

export const NOW = 1_700_000_000_000
export const ANN = { userId: 'ann', isAdmin: false }
export const BOB = { userId: 'bob', isAdmin: false }
export const FILM = 'm1'
export const BODY = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251))

const stream = (index: number, kind: 'video' | 'audio' | 'subtitle', codec: string) => ({
  index,
  kind,
  codec,
  profile: null,
  language: kind === 'video' ? null : 'eng',
  channels: kind === 'audio' ? 2 : null,
  bitDepth: kind === 'video' ? 8 : null,
  hdr: null,
  width: kind === 'video' ? 1920 : null,
  height: kind === 'video' ? 1080 : null,
  isDefault: index < 2,
  isForced: false,
  title: null,
  isHearingImpaired: false,
})

export interface FakeConverter {
  readonly jobs: Map<string, MediaOfflineJob>
  readonly asked: { readonly jobId: string; readonly plan: MediaOfflinePlan }[]
  readonly removed: string[]
  /** Smaller pictures the converter makes at once; `unreadable`: it does not say. */
  maxEncodes: number | 'unreadable'
  /** Finish a job: writes the made video. */
  finish(jobId: string): Buffer
}

export interface OfflineRig {
  readonly base: string
  readonly dir: string
  readonly film: string
  readonly store: LibraryStore
  readonly offline: MediaOffline
  readonly converter: FakeConverter
  readonly logger: RecordingLogger
  /** What each change event was given. */
  readonly announced: unknown[][]
  readonly db: RealDb['db']
  readonly clock: { now: number }
  /** Accounts that hold the Media right no more. */
  readonly without: Set<string>
  /** The title leaves the library. */
  forget(itemId: string): Promise<void>
  /** Another film of `sizeBytes`, in the same container. */
  addFilm(itemId: string, sizeBytes: number): Promise<void>
  /** Run once the subtitle files of a film are listed, inside each ask. */
  hold: () => Promise<void>
  close(): Promise<void>
}

export interface RigOptions {
  /** The bytes of the film; a large one stays in flight while its reader waits. */
  readonly body?: Buffer
  /** A text subtitle inside the film. */
  readonly embedded?: boolean
}

export async function offlineRig(
  container: 'mp4' | 'mkv' = 'mp4',
  options: RigOptions = {},
): Promise<OfflineRig> {
  const body = options.body ?? BODY
  const real: RealDb = await openRealDb()
  const logger = recordingLogger()
  const clock = { now: NOW }
  const store = new LibraryStore(
    real.db,
    logger,
    () => 'en',
    () => clock.now,
  )
  await store.init()
  const root = join(realpathSync(real.dir), 'library')
  mkdirSync(root)
  const film = join(root, `film.${container}`)
  writeFileSync(film, body)
  writeFileSync(join(root, 'film.en.srt'), '1\n00:00:01,000 --> 00:00:02,000\nhello\n')
  await real.db.upsertMany(
    ITEMS,
    ['id'],
    [asDb(itemRow({ id: FILM, kind: 'movie', title: 'Lantern', filePath: film }))],
  )
  await real.db.upsertMany(
    FILES,
    ['path'],
    [
      {
        path: film,
        sizeBytes: body.length,
        mtimeMs: Math.trunc(statSync(film).mtimeMs),
        probedAt: 1,
        probeOk: true,
        container,
        durationMs: 60_000,
        streams: [
          stream(0, 'video', 'h264'),
          stream(1, 'audio', 'aac'),
          stream(2, 'audio', 'dts'),
          ...(options.embedded === true ? [stream(3, 'subtitle', 'subrip')] : []),
        ],
        chapters: [],
        probeError: null,
      },
    ],
  )

  const made = join(realpathSync(real.dir), 'made')
  const converter: FakeConverter = {
    jobs: new Map(),
    asked: [],
    removed: [],
    maxEncodes: 2,
    finish(jobId) {
      mkdirSync(join(made, jobId), { recursive: true })
      const path = join(made, jobId, 'video.mp4')
      const bytes = Buffer.alloc(500, 3)
      writeFileSync(path, bytes)
      converter.jobs.set(jobId, {
        jobId,
        state: 'ready',
        percent: null,
        reason: null,
        readyAt: clock.now,
        video: { path, size: bytes.length },
        subtitles: [],
      })
      return bytes
    },
  }
  const without = new Set<string>()
  const announced: unknown[][] = []
  const waits: { hold: () => Promise<void> } = { hold: async () => undefined }
  const roots = async (): Promise<readonly string[]> => [root]
  const offline = createMediaOffline({
    db: real.db,
    logger,
    now: () => clock.now,
    file: (userId, itemId) => store.playableFile(userId, itemId),
    item: (userId, itemId) => store.itemRow(userId, itemId),
    refusal: (userId, itemId, parentId) => store.whyHeldRefused(userId, itemId, parentId),
    servable: async (path) => resolveServable(path, await roots()),
    stat: fileVersionOf,
    subtitleFiles: async (userId, itemId) => {
      const listed = await store.subtitleSidecars(userId, itemId)
      const found = await servableSubtitleFiles(listed, await roots())
      await waits.hold()
      return found
    },
    cover: async () => ({ bytes: Buffer.from([1, 2, 3]), contentType: 'image/jpeg' }),
    resume: async () => ({ positionMs: 5_000, updatedAt: NOW }),
    serverLanguage: () => 'en',
    mayUseMedia: async (userId) => !without.has(userId),
    converter: {
      make: async ({ jobId, plan }) => {
        converter.asked.push({ jobId, plan })
        if (!converter.jobs.has(jobId))
          converter.jobs.set(jobId, {
            jobId,
            state: 'waiting',
            percent: null,
            reason: null,
            readyAt: null,
            video: null,
            subtitles: [],
          })
        return { ok: true }
      },
      jobs: async ({ jobIds }) => jobIds.flatMap((id) => converter.jobs.get(id) ?? []),
      limits: async () => {
        if (converter.maxEncodes === 'unreadable') throw new Error('no provider')
        return { maxEncodes: converter.maxEncodes }
      },
      remove: async ({ jobId }) => {
        converter.removed.push(jobId)
        converter.jobs.delete(jobId)
        rmSync(join(made, jobId), { recursive: true, force: true })
      },
    },
    announce: (...said: unknown[]) => announced.push(said),
    dir: join(realpathSync(real.dir), 'packages'),
  })
  const handler = offline.plane({ recheckMs: 10 })
  const server: Server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    base: `http://127.0.0.1:${String(port)}`,
    dir: realpathSync(real.dir),
    film,
    store,
    offline,
    converter,
    logger,
    announced,
    clock,
    without,
    db: real.db,
    get hold() {
      return waits.hold
    },
    set hold(next) {
      waits.hold = next
    },
    forget: async (itemId) => {
      await real.db.deleteWhere(ITEMS, { where: { id: itemId } })
    },
    addFilm: async (itemId, sizeBytes) => {
      const path = join(root, `${itemId}.${container}`)
      writeFileSync(path, '')
      // Sparse: the length is real, the disk is not used.
      truncateSync(path, sizeBytes)
      await real.db.upsertMany(
        ITEMS,
        ['id'],
        [asDb(itemRow({ id: itemId, kind: 'movie', title: itemId, filePath: path }))],
      )
      await real.db.upsertMany(
        FILES,
        ['path'],
        [
          {
            path,
            sizeBytes,
            mtimeMs: Math.trunc(statSync(path).mtimeMs),
            probedAt: 1,
            probeOk: true,
            container,
            durationMs: 60_000,
            streams: [stream(0, 'video', 'h264'), stream(1, 'audio', 'aac')],
            chapters: [],
            probeError: null,
          },
        ],
      )
    },
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
      real.close()
    },
  }
}
