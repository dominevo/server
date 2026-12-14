import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MarkerStore } from '../marker-store.js'
import { LibraryStore } from '../library-store.js'
import { ScanController } from '../scan-controller.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import {
  createAudioMarkerDetector,
  type AudioWindowReader,
  type MarkerDetector,
  type MarkerFinding,
  type SeasonMarkerInput,
  PartialDetectionError,
} from '../markers.js'
import {
  MarkerService,
  MARKERS_MAX_ATTEMPTS,
  seasonAudioLanguage,
  type MarkerServiceDeps,
} from '../markers-service.js'
import { FILES, ITEMS, MARKERS, type FileRow, type ItemRow } from '../rows.js'
import { openRealDb, recordingAudit, recordingLogger, type RealDb } from './helpers.js'

const SERIES = 'folder:s:1'
const MOVIE = 'folder:m:1'

function episodeRow(number: number, season = 1, series = SERIES): ItemRow {
  return {
    id: `folder:e:${series}-${season}-${number}`,
    kind: 'episode',
    parentId: series,
    title: `Episode ${number}`,
    sortTitle: `episode ${number}`,
    titleFold: `episode ${number}`,
    year: null,
    seasonNumber: season,
    episodeNumber: number,
    overview: null,
    translations: null,
    details: null,
    tvdbId: null,
    tmdbId: null,
    imdbId: null,
    posterSource: null,
    fanartSource: null,
    sourceId: 'folder',
    filePath: `/tv/${series}/s${season}e${number}.mkv`,
    topLevel: false,
    addedAt: 1,
    seenAt: 1,
  }
}

const stream = (
  kind: 'video' | 'audio',
  language: string | null,
  isDefault: boolean,
  index: number,
) => ({
  index,
  kind,
  codec: kind === 'video' ? 'h264' : 'aac',
  profile: null,
  language,
  channels: kind === 'audio' ? 2 : null,
  bitDepth: null,
  hdr: null,
  width: kind === 'video' ? 1920 : null,
  height: kind === 'video' ? 1080 : null,
  isDefault,
  isForced: false,
})

function fileRow(
  path: string,
  sizeBytes = 1000,
  audio = [stream('audio', 'jpn', true, 1)],
): FileRow {
  return {
    path,
    sizeBytes,
    mtimeMs: 5,
    probedAt: 1,
    probeOk: true,
    container: 'mkv',
    durationMs: 1_440_000,
    streams: [stream('video', null, true, 0), ...audio],
    chapters: [],
    probeError: null,
  }
}

describe('the markers job and their exposure on the item', () => {
  let real: RealDb
  let store: LibraryStore
  let markerStore: MarkerStore
  let logger: ReturnType<typeof recordingLogger>
  let inputs: SeasonMarkerInput[]
  let detect: (input: SeasonMarkerInput) => Promise<ReadonlyMap<string, MarkerFinding>>
  let enabled: boolean

  /** Every episode gets an intro at its own number of seconds and the same ending. */
  const finding = (input: SeasonMarkerInput): ReadonlyMap<string, MarkerFinding> =>
    new Map(
      input.episodes.map((episode, index) => [
        episode.itemId,
        { intro: { startSec: 10 + index, endSec: 80 + index }, credits: { startSec: 1300 } },
      ]),
    )

  const service = (extra: Partial<MarkerServiceDeps> = {}): MarkerService =>
    new MarkerService({
      store: markerStore,
      detectors: [
        {
          id: 'audio',
          detect: async (input) => {
            inputs.push(input)
            return detect(input)
          },
        },
      ],
      enabled: () => enabled,
      inRoots: async () => true,
      logger,
      now: () => 42,
      ...extra,
    })

  async function seed(
    episodes: readonly ItemRow[],
    files: readonly FileRow[] = episodes.map((e) => fileRow(e.filePath ?? '')),
  ): Promise<void> {
    await real.db.upsertMany(ITEMS, ['id'], episodes)
    await real.db.upsertMany(FILES, ['path'], files)
  }

  const run = async (jobs: MarkerService = service()): Promise<void> => {
    jobs.sweep(await store.markerSeasons(), () => 'urgent')
    await jobs.settled()
  }

  beforeEach(async () => {
    real = await openRealDb()
    logger = recordingLogger()
    markerStore = new MarkerStore(real.db, logger)
    store = new LibraryStore(real.db, logger, undefined, undefined, undefined, null, markerStore)
    await store.init()
    inputs = []
    detect = async (input) => finding(input)
    enabled = true
  })
  afterEach(() => real.close())

  it('stores the markers and the item read the player uses carries them', async () => {
    const episodes = [1, 2, 3, 4].map((n) => episodeRow(n))
    await seed(episodes)
    await run()
    const detail = await store.getItem('ann', 'folder:e:folder:s:1-1-2')
    expect(detail?.markers).toEqual({
      intro: { startSec: 11, endSec: 81 },
      credits: { startSec: 1300 },
    })
    expect(logger.lines.some((line) => line.message === 'markers computed')).toBe(true)
  })

  it('an episode whose markers were never computed has none, and so does a movie', async () => {
    await seed([episodeRow(1)])
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      [
        {
          ...episodeRow(1),
          id: MOVIE,
          kind: 'movie',
          parentId: null,
          seasonNumber: null,
          episodeNumber: null,
          filePath: '/m/a.mkv',
          topLevel: true,
        },
      ],
    )
    await real.db.upsertMany(FILES, ['path'], [fileRow('/m/a.mkv')])
    await run()
    expect((await store.getItem('ann', 'folder:e:folder:s:1-1-1'))?.markers).toEqual({
      intro: null,
      credits: null,
    })
    expect((await store.getItem('ann', MOVIE))?.markers).toEqual({ intro: null, credits: null })
    expect(await markerStore.rowsOf([MOVIE])).toEqual([])
    expect(inputs).toEqual([])
  })

  it('does not read a season again while its files are unchanged', async () => {
    await seed([1, 2, 3, 4].map((n) => episodeRow(n)))
    await run()
    await run()
    expect(inputs).toHaveLength(1)
  })

  it('reads the season again when one episode file changed, and serves nothing for it until then', async () => {
    const episodes = [1, 2, 3, 4].map((n) => episodeRow(n))
    await seed(episodes)
    await run()
    const changed = episodes[1]
    expect(changed).toBeDefined()
    await real.db.upsertMany(FILES, ['path'], [fileRow(changed?.filePath ?? '', 2000)])
    expect((await store.getItem('ann', changed?.id ?? ''))?.markers).toEqual({
      intro: null,
      credits: null,
    })
    expect((await store.getItem('ann', episodes[0]?.id ?? ''))?.markers.intro).not.toBeNull()
    await run()
    expect(inputs).toHaveLength(2)
    expect((await store.getItem('ann', changed?.id ?? ''))?.markers.intro).not.toBeNull()
  })

  it('does nothing and says so when the job is switched off', async () => {
    await seed([1, 2, 3, 4].map((n) => episodeRow(n)))
    enabled = false
    const jobs = service()
    jobs.enqueue({ seriesId: SERIES, seasonNumber: 1, episodes: [] })
    await jobs.settled()
    const seasons = await store.markerSeasons()
    const direct = seasons[0]
    expect(direct).toBeDefined()
    if (direct !== undefined) jobs.enqueue(direct)
    await jobs.settled()
    expect(inputs).toEqual([])
    expect(await real.db.count(MARKERS)).toBe(0)
    expect(logger.lines.some((line) => line.message === 'markers skipped')).toBe(true)
  })

  it('writes one audit row per season: ok when computed, skipped with its reason when switched off', async () => {
    const audit = recordingAudit()
    await seed([1, 2, 3, 4].map((n) => episodeRow(n)))
    const jobs = service({ audit })
    const [season] = await store.markerSeasons()
    if (season === undefined) throw new Error('no season seeded')
    jobs.enqueue(season)
    await jobs.settled()
    expect(audit.events).toHaveLength(1)
    expect(audit.events[0]).toMatchObject({
      action: 'markers',
      outcome: 'ok',
      subject: { kind: 'season', id: `${SERIES}:1` },
    })
    enabled = false
    const off = service({ audit })
    off.enqueue(season)
    await off.settled()
    expect(audit.events[1]).toMatchObject({
      action: 'markers',
      outcome: 'skipped',
      reason: 'disabled',
    })
  })

  it('a season of two episodes cannot be judged: no detector, a null row, the reason logged', async () => {
    await seed([1, 2].map((n) => episodeRow(n)))
    await run()
    expect(inputs).toEqual([])
    expect(await real.db.count(MARKERS)).toBe(2)
    const skipped = logger.lines.find((line) => line.message === 'markers skipped')
    expect(skipped?.tags).toMatchObject({ seriesId: SERIES, season: 1 })
    await run()
    expect(logger.lines.filter((line) => line.message === 'markers skipped')).toHaveLength(1)
  })

  it('reads every episode in the one language of the season and leaves out one that has not it', async () => {
    const episodes = [1, 2, 3, 4, 5].map((n) => episodeRow(n))
    const files = episodes.map((episode, index) =>
      fileRow(
        episode.filePath ?? '',
        1000,
        index === 4
          ? [stream('audio', 'eng', true, 1)]
          : [stream('audio', 'eng', false, 1), stream('audio', 'jpn', true, 2)],
      ),
    )
    await seed(episodes, files)
    await run()
    const input = inputs[0]
    expect(input?.episodes.map((episode) => [episode.itemId, episode.audioOrdinal])).toEqual(
      episodes.slice(0, 4).map((episode) => [episode.id, 1]),
    )
    const left = logger.lines.find((line) => line.message === 'markers: an episode is left out')
    expect(left?.tags).toMatchObject({ itemId: episodes[4]?.id })
    const rows = await markerStore.rowsOf(episodes.map((episode) => episode.id))
    expect(rows.every((row) => row.audioTrack === 'jpn')).toBe(true)
    expect(rows.find((row) => row.itemId === episodes[4]?.id)?.introStartSec).toBeNull()
  })

  it('picks the most common default language, the alphabetically first on a tie', () => {
    const ep = (language: string) => ({
      itemId: language,
      episodeNumber: 1,
      path: '/x',
      sizeBytes: 1,
      mtimeMs: 1,
      durationSec: 1,
      audio: [{ language, isDefault: true }],
    })
    expect(seasonAudioLanguage([ep('jpn'), ep('eng'), ep('eng')])).toBe('eng')
    expect(seasonAudioLanguage([ep('jpn'), ep('eng')])).toBe('eng')
    expect(seasonAudioLanguage([])).toBeNull()
  })

  it('a failed run stores nothing, logs the reason and is tried a bounded number of times', async () => {
    await seed([1, 2, 3, 4].map((n) => episodeRow(n)))
    detect = async () => {
      throw new Error('ffmpeg exploded')
    }
    const jobs = service()
    for (let attempt = 0; attempt < MARKERS_MAX_ATTEMPTS + 2; attempt += 1) await run(jobs)
    expect(inputs).toHaveLength(MARKERS_MAX_ATTEMPTS)
    expect(await real.db.count(MARKERS)).toBe(0)
    const failed = logger.lines.find((line) => line.message === 'markers failed')
    expect(failed?.tags).toMatchObject({ seriesId: SERIES, season: 1 })
  })

  it('a second detector fills the ending the first could not find, and only that', async () => {
    await seed([1, 2, 3, 4].map((n) => episodeRow(n)))
    const audio: MarkerDetector = {
      id: 'audio',
      detect: async (input) =>
        new Map(
          input.episodes.map((episode) => [
            episode.itemId,
            { intro: { startSec: 3, endSec: 50 }, credits: null },
          ]),
        ),
    }
    const video: MarkerDetector = {
      id: 'video',
      detect: async (input) =>
        new Map(
          input.episodes.map((episode) => [
            episode.itemId,
            { intro: { startSec: 1, endSec: 2 }, credits: { startSec: 1350 } },
          ]),
        ),
    }
    await run(service({ detectors: [audio, video] }))
    expect((await store.getItem('ann', 'folder:e:folder:s:1-1-1'))?.markers).toEqual({
      intro: { startSec: 3, endSec: 50 },
      credits: { startSec: 1350 },
    })
  })

  describe('a per-episode detector that cannot read one episode', () => {
    const BROKEN = 'folder:e:folder:s:1-1-2'

    it('stores the audio findings for every episode and reads only that episode again, by that detector', async () => {
      await seed([1, 2, 3, 4].map((n) => episodeRow(n)))
      let audioRuns = 0
      const videoSeen: string[][] = []
      let videoBroken = true
      const audio: MarkerDetector = {
        id: 'audio',
        detect: async (input) => {
          audioRuns += 1
          return new Map(
            input.episodes.map((episode) => [
              episode.itemId,
              { intro: { startSec: 3, endSec: 50 }, credits: null },
            ]),
          )
        },
      }
      const video: MarkerDetector = {
        id: 'video',
        perEpisode: true,
        detect: async (input) => {
          videoSeen.push(input.episodes.map((episode) => episode.itemId))
          const found = new Map<string, MarkerFinding>(
            input.episodes
              .filter((episode) => !(videoBroken && episode.itemId === BROKEN))
              .map((episode) => [episode.itemId, { intro: null, credits: { startSec: 1350 } }]),
          )
          if (videoBroken && input.episodes.some((episode) => episode.itemId === BROKEN))
            throw new PartialDetectionError('picture unreadable', found, [BROKEN])
          return found
        },
      }
      const jobs = service({ detectors: [audio, video] })
      await run(jobs)
      const marks = async (n: number) =>
        (await store.getItem('ann', `folder:e:folder:s:1-1-${n}`))?.markers
      expect(await marks(1)).toEqual({
        intro: { startSec: 3, endSec: 50 },
        credits: { startSec: 1350 },
      })
      // The broken episode keeps its intro; only its ending is missing.
      expect(await marks(2)).toEqual({ intro: { startSec: 3, endSec: 50 }, credits: null })
      expect(
        logger.lines.some(
          (line) => line.message.includes('tried again later') && line.tags['itemId'] === BROKEN,
        ),
      ).toBe(true)

      videoBroken = false
      videoSeen.length = 0
      await run(jobs)
      expect(audioRuns).toBe(1)
      expect(videoSeen).toEqual([[BROKEN]])
      expect(await marks(2)).toEqual({
        intro: { startSec: 3, endSec: 50 },
        credits: { startSec: 1350 },
      })
      // Settled: a further sweep reads nothing.
      videoSeen.length = 0
      await run(jobs)
      expect(videoSeen).toEqual([])
      expect(audioRuns).toBe(1)
    })

    it('gives up on the per-episode pass after the bounded number of attempts, keeping the audio findings', async () => {
      await seed([1, 2, 3, 4].map((n) => episodeRow(n)))
      let videoRuns = 0
      const audio: MarkerDetector = {
        id: 'audio',
        detect: async (input) =>
          new Map(
            input.episodes.map((episode) => [
              episode.itemId,
              { intro: { startSec: 3, endSec: 50 }, credits: null },
            ]),
          ),
      }
      const video: MarkerDetector = {
        id: 'video',
        perEpisode: true,
        detect: async (input) => {
          videoRuns += 1
          throw new PartialDetectionError('picture unreadable', new Map(), [
            input.episodes[0]?.itemId ?? '',
          ])
        },
      }
      const jobs = service({ detectors: [audio, video] })
      for (let i = 0; i < MARKERS_MAX_ATTEMPTS + 3; i += 1) await run(jobs)
      // One pass in the full run, then at most MARKERS_MAX_ATTEMPTS per-episode retries.
      expect(videoRuns).toBe(1 + MARKERS_MAX_ATTEMPTS)
      expect((await store.getItem('ann', 'folder:e:folder:s:1-1-1'))?.markers.intro).toEqual({
        startSec: 3,
        endSec: 50,
      })
    })
  })

  describe('an episode that cannot be read', () => {
    const SILENCE = new Int16Array(8000 * 60)

    it('stores nothing under the fingerprint, so the next sweep reads the season again', async () => {
      await seed([1, 2, 3, 4].map((n) => episodeRow(n)))
      let reads = 0
      let broken = true
      const read: AudioWindowReader = async () => {
        reads += 1
        if (broken) throw new Error('nas is gone')
        return SILENCE
      }
      const jobs = service({ detectors: [createAudioMarkerDetector({ read, logger })] })
      await run(jobs)
      expect(await real.db.count(MARKERS)).toBe(0)
      const firstReads = reads
      expect(logger.lines.some((line) => line.message === 'markers failed')).toBe(true)
      await run(jobs)
      expect(reads).toBeGreaterThan(firstReads)
      broken = false
      await run(jobs)
      expect(await real.db.count(MARKERS)).toBe(4)
    })

    it('one unreadable episode fails the whole season: the others are not stored as "no marker"', async () => {
      const episodes = [1, 2, 3, 4].map((n) => episodeRow(n))
      await seed(episodes)
      const read: AudioWindowReader = async (job) => {
        if (job.inputPath === episodes[2]?.filePath) throw new Error('corrupt file')
        return SILENCE
      }
      await run(service({ detectors: [createAudioMarkerDetector({ read, logger })] }))
      expect(await real.db.count(MARKERS)).toBe(0)
      const warned = logger.lines.find((line) => line.message.includes('could not be read'))
      expect(warned?.tags).toMatchObject({ seriesId: SERIES, season: 1, itemId: episodes[2]?.id })
    })
  })

  it('turning the job on takes effect at the next scan, which the settings change triggers', async () => {
    const rig = scanRig(real.db, logger)
    let scanned: () => void = () => undefined
    const afterScan = new Promise<void>((resolve) => {
      scanned = resolve
    })
    const jobs = service()
    const scans = new ScanController(
      rig.deps,
      async () => ARR_SOURCES,
      logger,
      async () => {
        await jobs.sweepFrom(
          () => store.markerSeasons(),
          () => 'urgent',
        )
        await jobs.settled()
        scanned()
      },
    )
    enabled = true
    scans.start('settings')
    await afterScan
    // The scanned library has a season of one episode: judged "too few", which is stored as a null row.
    expect(await real.db.count(MARKERS)).toBeGreaterThan(0)
  })

  it('a scan with the job off sweeps nothing', async () => {
    const rig = scanRig(real.db, logger)
    let scanned: () => void = () => undefined
    const afterScan = new Promise<void>((resolve) => {
      scanned = resolve
    })
    const jobs = service()
    const scans = new ScanController(
      rig.deps,
      async () => ARR_SOURCES,
      logger,
      async () => {
        await jobs.sweepFrom(
          () => store.markerSeasons(),
          () => 'urgent',
        )
        await jobs.settled()
        scanned()
      },
    )
    enabled = false
    scans.start('settings')
    await afterScan
    expect(await real.db.count(MARKERS)).toBe(0)
  })
})
