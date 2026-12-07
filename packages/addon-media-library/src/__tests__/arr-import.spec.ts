import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ArrImportController } from '../arr-import-controller.js'
import { runArrImport, type ArrImportDeps } from '../arr-import-run.js'
import { arrSourcesOn } from '../arr-import.js'
import type { LibraryDb } from '../db.js'
import { LibraryStore } from '../library-store.js'
import { onlineSubtitleFolderName } from '../online-subtitles.js'
import {
  BLOCKS,
  ITEMS,
  MARKERS,
  PINS,
  PROGRESS,
  WATCHLIST,
  type ItemRow,
  type MarkerRow,
  type PinRow,
} from '../rows.js'
import { folderOf } from '../trickplay.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'
import { asDb, itemRow } from './plex-fixtures.js'

const arr = (over: Partial<ItemRow> & Pick<ItemRow, 'id' | 'kind' | 'title'>): ItemRow =>
  itemRow({
    sourceId: over.id.startsWith('arr-movies') ? 'arr-movies' : 'arr-series',
    recentAt: null,
    ...over,
  })
const folder = (over: Partial<ItemRow> & Pick<ItemRow, 'id' | 'kind' | 'title'>): ItemRow =>
  itemRow({ sourceId: 'folder', recentAt: null, ...over })

const ROWS: readonly ItemRow[] = [
  // movies
  arr({
    id: 'arr-movies:m:1',
    kind: 'movie',
    title: 'Alpha',
    filePath: '/m/a.mkv',
    addedAt: 100,
    recentAt: 900,
  }),
  folder({
    id: 'folder:m:a',
    kind: 'movie',
    title: 'Alpha',
    filePath: '/m/a.mkv',
    addedAt: 500,
    recentAt: 500,
  }),
  arr({
    id: 'arr-movies:m:2',
    kind: 'movie',
    title: 'Beta (no file on disk here)',
    filePath: '/gone/b.mkv',
  }),
  arr({ id: 'arr-movies:m:3', kind: 'movie', title: 'Gamma (wanted)', filePath: null }),
  // a series that links: two episodes with a file, one without
  arr({ id: 'arr-series:s:1', kind: 'series', title: 'Show', addedAt: 50, recentAt: 700 }),
  arr({
    id: 'arr-series:e:1',
    kind: 'episode',
    title: 'E1',
    parentId: 'arr-series:s:1',
    filePath: '/tv/show/1.mkv',
    topLevel: false,
  }),
  arr({
    id: 'arr-series:e:2',
    kind: 'episode',
    title: 'E2',
    parentId: 'arr-series:s:1',
    filePath: '/tv/show/2.mkv',
    topLevel: false,
  }),
  arr({
    id: 'arr-series:e:3',
    kind: 'episode',
    title: 'E3',
    parentId: 'arr-series:s:1',
    filePath: null,
    topLevel: false,
  }),
  folder({ id: 'folder:s:show', kind: 'series', title: 'Show', addedAt: 600, recentAt: 600 }),
  folder({
    id: 'folder:e:1',
    kind: 'episode',
    title: 'F1',
    parentId: 'folder:s:show',
    filePath: '/tv/show/1.mkv',
    topLevel: false,
  }),
  folder({
    id: 'folder:e:2',
    kind: 'episode',
    title: 'F2',
    parentId: 'folder:s:show',
    filePath: '/tv/show/2.mkv',
    topLevel: false,
  }),
  // a split series: its episodes land under two folder series
  arr({ id: 'arr-series:s:2', kind: 'series', title: 'Split' }),
  arr({
    id: 'arr-series:e:4',
    kind: 'episode',
    title: 'S1',
    parentId: 'arr-series:s:2',
    filePath: '/tv/x/1.mkv',
    topLevel: false,
  }),
  arr({
    id: 'arr-series:e:5',
    kind: 'episode',
    title: 'S2',
    parentId: 'arr-series:s:2',
    filePath: '/tv/y/1.mkv',
    topLevel: false,
  }),
  folder({ id: 'folder:s:x', kind: 'series', title: 'Split X' }),
  folder({ id: 'folder:s:y', kind: 'series', title: 'Split Y' }),
  folder({
    id: 'folder:e:x1',
    kind: 'episode',
    title: 'X1',
    parentId: 'folder:s:x',
    filePath: '/tv/x/1.mkv',
    topLevel: false,
  }),
  folder({
    id: 'folder:e:y1',
    kind: 'episode',
    title: 'Y1',
    parentId: 'folder:s:y',
    filePath: '/tv/y/1.mkv',
    topLevel: false,
  }),
]

const marker = (itemId: string, computedAt: number): MarkerRow => ({
  itemId,
  seasonFingerprint: 'sf',
  fileFingerprint: 'ff',
  introStartSec: 1,
  introEndSec: 2,
  creditsStartSec: null,
  audioTrack: null,
  source: 'audio',
  detectorsPending: false,
  computedAt,
})
const pin = (itemId: string, source: PinRow['source'], tmdbId: number): PinRow => ({
  itemId,
  source,
  kind: 'movie',
  tvdbId: null,
  tmdbId,
  imdbId: null,
  pinnedAt: 1,
})
const progress = (userId: string, itemId: string, updatedAt: number, positionMs: number) => ({
  userId,
  itemId,
  positionMs,
  durationMs: 10_000,
  updatedAt,
  watched: false,
})

describe('Sonarr/Radarr import', () => {
  let real: RealDb
  let store: LibraryStore
  let dir: string
  const logger = recordingLogger()
  let clock = 1_900_000_000_000

  const deps = (over: Partial<ArrImportDeps> = {}): ArrImportDeps => ({
    store,
    db: real.db,
    logger,
    now: () => (clock += 1),
    trickplayDir: join(dir, 'trickplay'),
    onlineSubtitlesDir: join(dir, 'online-subtitles'),
    ...over,
  })

  const ids = async (collection: string, field: string, db: LibraryDb = real.db) =>
    (await db.query(collection)).map((row) => String(row[field])).toSorted()

  beforeEach(async () => {
    real = await openRealDb()
    dir = mkdtempSync(join(tmpdir(), 'arr-import-'))
    logger.lines.length = 0
    store = new LibraryStore(real.db, logger)
    await store.init()
    await real.db.upsertMany(ITEMS, ['id'], ROWS.map(asDb))
    await real.db.upsertMany(
      PROGRESS,
      ['userId', 'itemId'],
      [
        progress('u1', 'arr-movies:m:1', 2000, 7000), // arr newer than the target
        progress('u1', 'folder:m:a', 1000, 1000),
        progress('u2', 'arr-movies:m:1', 1000, 1000), // target newer
        progress('u2', 'folder:m:a', 2000, 8000),
        progress('u3', 'arr-series:e:1', 1500, 3000), // no target row
      ],
    )
    await real.db.upsertMany(
      WATCHLIST,
      ['userId', 'itemId'],
      [
        { userId: 'u1', itemId: 'arr-movies:m:1', addedAt: 10 },
        { userId: 'u2', itemId: 'arr-movies:m:1', addedAt: 20 },
        { userId: 'u2', itemId: 'folder:m:a', addedAt: 99 },
        { userId: 'u3', itemId: 'folder:m:a', addedAt: 30 },
        { userId: 'u1', itemId: 'arr-series:s:1', addedAt: 40 },
      ],
    )
    await real.db.upsertMany(
      BLOCKS,
      ['userId', 'itemId'],
      [
        { userId: 'u1', itemId: 'arr-movies:m:1', blockedAt: 1 },
        { userId: 'u9', itemId: 'folder:m:a', blockedAt: 2 },
        { userId: 'u1', itemId: 'arr-series:s:1', blockedAt: 3 },
      ],
    )
    await real.db.upsertMany(
      PINS,
      ['itemId', 'source'],
      [
        pin('arr-movies:m:1', 'plex', 111),
        pin('arr-movies:m:1', 'manual', 222),
        pin('folder:m:a', 'plex', 999),
      ],
    )
    await real.db.upsertMany(
      MARKERS,
      ['itemId'],
      [
        marker('arr-series:e:1', 5),
        marker('arr-series:e:2', 6),
        marker('folder:e:2', 77),
        marker('arr-movies:m:2', 8),
      ],
    )
  })
  afterEach(() => {
    real.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('refuses while a Sonarr or Radarr source is still ON, by name, and starts nothing', async () => {
    const controller = new ArrImportController(logger, () => 1)
    const on = arrSourcesOn({
      series: { baseUrl: 'http://s', apiKey: 'k', pathFrom: '', pathTo: '' },
      movies: null,
    })
    expect(on).toEqual(['Sonarr'])
    const result = controller.start('run', on, deps())
    expect(result).toMatchObject({ started: false, reason: 'arr-source-on', sources: ['Sonarr'] })
    expect(controller.status().running).toBe(false)
    expect(await real.db.count(ITEMS)).toBe(ROWS.length)
    expect(arrSourcesOn({ series: null, movies: null })).toEqual([])
  })

  it('a preview reports the links and the per-store counts and writes NOTHING', async () => {
    mkdirSync(join(dir, 'trickplay', folderOf('arr-movies:m:1')), { recursive: true })
    const before = {
      items: await real.db.count(ITEMS),
      progress: await real.db.count(PROGRESS),
      watchlist: await real.db.count(WATCHLIST),
      blocks: await real.db.count(BLOCKS),
      pins: await real.db.count(PINS),
      markers: await real.db.count(MARKERS),
    }
    const report = await runArrImport(deps(), 'preview')
    expect({
      items: await real.db.count(ITEMS),
      progress: await real.db.count(PROGRESS),
      watchlist: await real.db.count(WATCHLIST),
      blocks: await real.db.count(BLOCKS),
      pins: await real.db.count(PINS),
      markers: await real.db.count(MARKERS),
    }).toEqual(before)
    expect(existsSync(join(dir, 'trickplay', folderOf('arr-movies:m:1')))).toBe(true)
    expect(report.linked).toEqual({ movies: 1, episodes: 2, series: 1 })
    expect(report.stores.progress).toEqual({ moved: 1, merged: 1, collisions: 1 })
    expect(report.dirsRenamed).toEqual({ trickplay: null, onlineSubtitles: null })
    expect(report.progress).toMatchObject({ total: 4, done: null, error: null })
  })

  it('links movies and episodes by filePath, a series through its episodes parent; the split series and the unmatched stay', async () => {
    const report = await runArrImport(deps(), 'run')
    expect(report.linked).toEqual({ movies: 1, episodes: 2, series: 1 })
    expect(report.emptyEpisodes).toBe(1)
    expect(report.split).toMatchObject({ count: 1, listed: [{ id: 'arr-series:s:2' }] })
    const remaining = await ids(ITEMS, 'id')
    // Linked arr rows (and the file-less episode of the linked series) are gone, the rest is untouched.
    for (const gone of [
      'arr-movies:m:1',
      'arr-series:s:1',
      'arr-series:e:1',
      'arr-series:e:2',
      'arr-series:e:3',
    ])
      expect(remaining).not.toContain(gone)
    for (const kept of [
      'arr-movies:m:2',
      'arr-movies:m:3',
      'arr-series:s:2',
      'arr-series:e:4',
      'arr-series:e:5',
      'folder:m:a',
      'folder:s:show',
      'folder:e:1',
    ])
      expect(remaining).toContain(kept)
    expect(report.unmatched.listed.map((entry) => entry.id).toSorted()).toEqual([
      'arr-movies:m:2',
      'arr-movies:m:3',
    ])
    expect(logger.lines.some((line) => line.tags['itemId'] === 'arr-movies:m:2')).toBe(true)
  })

  it('carries progress newer-wins, the watchlist as a union, blocks as the targets, pins and markers re-keyed', async () => {
    const report = await runArrImport(deps(), 'run')
    const prog = (await real.db.query(PROGRESS))
      .map((r) => `${r['userId']}|${r['itemId']}|${r['positionMs']}`)
      .toSorted()
    expect(prog).toEqual(['u1|folder:m:a|7000', 'u2|folder:m:a|8000', 'u3|folder:e:1|3000'])

    const watch = (await real.db.query(WATCHLIST))
      .map((r) => `${r['userId']}|${r['itemId']}|${r['addedAt']}`)
      .toSorted()
    expect(watch).toEqual([
      'u1|folder:m:a|10',
      'u1|folder:s:show|40',
      'u2|folder:m:a|20', // union keeps the older add date
      'u3|folder:m:a|30',
    ])

    const blocks = (await real.db.query(BLOCKS))
      .map((r) => `${r['userId']}|${r['itemId']}`)
      .toSorted()
    // The movie's target already had a block row: it wins and the arr one is dropped. The series had none: copied.
    expect(blocks).toEqual(['u1|folder:s:show', 'u9|folder:m:a'])
    expect(report.stores.blocks).toEqual({ moved: 1, merged: 0, collisions: 1 })

    const pins = (await real.db.query(PINS))
      .map((r) => `${r['itemId']}|${r['source']}|${r['tmdbId']}`)
      .toSorted()
    // `plex` on the target stays (same source); `manual` has no counterpart and is re-keyed.
    expect(pins).toEqual(['folder:m:a|manual|222', 'folder:m:a|plex|999'])

    const markers = (await real.db.query(MARKERS))
      .map((r) => `${r['itemId']}|${r['computedAt']}`)
      .toSorted()
    // e1 re-keyed; e2's target had its own (kept); the unmatched movie's marker is untouched.
    expect(markers).toEqual(['arr-movies:m:2|8', 'folder:e:1|5', 'folder:e:2|77'])
    expect(report.stores.markers).toEqual({ moved: 1, merged: 0, collisions: 1 })
  })

  it('stamps the target with the older addedAt and the later recentAt', async () => {
    await runArrImport(deps(), 'run')
    const [movie] = await real.db.query(ITEMS, { where: { id: 'folder:m:a' } })
    expect(movie).toMatchObject({ addedAt: 100, recentAt: 900 })
    const [series] = await real.db.query(ITEMS, { where: { id: 'folder:s:show' } })
    expect(series).toMatchObject({ addedAt: 50, recentAt: 700 })
  })

  it('deletes no arr state that belongs to an unmatched row', async () => {
    await runArrImport(deps(), 'run')
    for (const collection of [PROGRESS, WATCHLIST, BLOCKS, PINS, MARKERS])
      for (const row of await real.db.query(collection))
        expect(String(row['itemId'])).not.toMatch(/^arr-(movies:m:1|series:(s:1|e:[12]))$/)
  })

  it('a second run moves nothing', async () => {
    await runArrImport(deps(), 'run')
    const snapshot = JSON.stringify([
      await ids(ITEMS, 'id'),
      (await real.db.query(PROGRESS)).map((r) => [r['userId'], r['itemId'], r['positionMs']]),
      await ids(WATCHLIST, 'itemId'),
      await ids(PINS, 'itemId'),
      await ids(MARKERS, 'itemId'),
    ])
    const again = await runArrImport(deps(), 'run')
    expect(again.linked).toEqual({ movies: 0, episodes: 0, series: 0 })
    expect(again.progress).toMatchObject({ total: 0, done: 0, error: null })
    expect(
      JSON.stringify([
        await ids(ITEMS, 'id'),
        (await real.db.query(PROGRESS)).map((r) => [r['userId'], r['itemId'], r['positionMs']]),
        await ids(WATCHLIST, 'itemId'),
        await ids(PINS, 'itemId'),
        await ids(MARKERS, 'itemId'),
      ]),
    ).toBe(snapshot)
  })

  it('renames the trickplay and online-subtitle dirs only when the target has none', async () => {
    const tp = join(dir, 'trickplay')
    const subs = join(dir, 'online-subtitles')
    // Movie: the arr dirs exist, the target has none -> renamed.
    mkdirSync(join(tp, folderOf('arr-movies:m:1')), { recursive: true })
    writeFileSync(join(tp, folderOf('arr-movies:m:1'), 'sheet.jpg'), 'x')
    mkdirSync(join(subs, onlineSubtitleFolderName('arr-movies:m:1')), { recursive: true })
    // Episode 1: the target already has a trickplay dir -> the arr one is left.
    mkdirSync(join(tp, folderOf('arr-series:e:1')), { recursive: true })
    mkdirSync(join(tp, folderOf('folder:e:1')), { recursive: true })
    const report = await runArrImport(deps(), 'run')
    expect(existsSync(join(tp, folderOf('folder:m:a'), 'sheet.jpg'))).toBe(true)
    expect(existsSync(join(tp, folderOf('arr-movies:m:1')))).toBe(false)
    expect(existsSync(join(subs, onlineSubtitleFolderName('folder:m:a')))).toBe(true)
    expect(existsSync(join(tp, folderOf('arr-series:e:1')))).toBe(true)
    expect(report.dirsRenamed).toEqual({ trickplay: 1, onlineSubtitles: 1 })
  })

  it('a failure stops the run and leaves the pairs not yet done untouched', async () => {
    const failing: LibraryDb = {
      ...real.db,
      upsertMany: async (collection, conflict, rows) => {
        if (collection === ITEMS && rows.some((row) => row['id'] === 'folder:e:1'))
          throw new Error('disk full')
        return real.db.upsertMany(collection, conflict, rows)
      },
    }
    const report = await runArrImport(deps({ db: failing }), 'run')
    expect(report.progress).toMatchObject({
      total: 4,
      done: 1, // the movie, pairs run movies first
      stoppedAt: 'arr-series:e:1',
      error: 'disk full',
    })
    const remaining = await ids(ITEMS, 'id')
    expect(remaining).not.toContain('arr-movies:m:1')
    for (const kept of ['arr-series:e:1', 'arr-series:e:2', 'arr-series:s:1'])
      expect(remaining).toContain(kept)
    // The pair that was stopped still has its state; the next run (db healthy) finishes it.
    expect(await ids(MARKERS, 'itemId')).toContain('arr-series:e:1')
    const rerun = await runArrImport(deps(), 'run')
    expect(rerun.progress).toMatchObject({ total: 3, done: 3, error: null })
    expect(await ids(MARKERS, 'itemId')).toContain('folder:e:1')
  })
})
