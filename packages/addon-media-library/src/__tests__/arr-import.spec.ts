import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ArrImportController } from '../arr-import-controller.js'
import { runArrImport, type ArrImportDeps } from '../arr-import-run.js'
import { arrSourcesOn } from '../arr-import.js'
import type { LibraryDb } from '../db.js'
import { LibraryBrowser } from '../library-browser.js'
import { LibraryStore } from '../library-store.js'
import { MatchGate } from '../match-gate.js'
import { onlineSubtitleFolderName } from '../online-subtitles.js'
import {
  CHOSEN_MATCHES,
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
import { LibraryIndexCache } from '../library-index.js'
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
  // A watched episode that has no file any more: its history must survive the import.
  arr({
    id: 'arr-series:e:6',
    kind: 'episode',
    title: 'E6',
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

const chosen = (itemId: string, tmdbId: number) => ({
  itemId,
  kind: 'movie',
  tmdbId,
  chosenBy: 'admin',
  chosenAt: 1,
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
    gate: new MatchGate(),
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
        progress('u1', 'arr-series:e:6', 1200, 10_000), // the empty episode's history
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
        { userId: 'u9', itemId: 'arr-movies:m:1', blockedAt: 4 }, // u9 has one on the target: the target's wins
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
    expect(report.emptyEpisodesKept).toBe(1)
    expect(report.emptyEpisodesDeleted).toBe(1)
    expect(report.split).toMatchObject({ count: 1, listed: [{ id: 'arr-series:s:2' }] })
    const remaining = await ids(ITEMS, 'id')
    // Linked arr rows (and the file-less episode of the linked series) are gone, the rest is untouched.
    for (const gone of [
      'arr-movies:m:1',
      'arr-series:s:1',
      'arr-series:e:1',
      'arr-series:e:2',
      'arr-series:e:3', // empty and without state: deleted
    ])
      expect(remaining).not.toContain(gone)
    // Empty but carrying progress: kept, under the folder series, source untouched.
    const [empty] = await real.db.query(ITEMS, { where: { id: 'arr-series:e:6' } })
    expect(empty).toMatchObject({ parentId: 'folder:s:show', sourceId: 'arr-series' })
    const [history] = await real.db.query(PROGRESS, { where: { itemId: 'arr-series:e:6' } })
    expect(history).toMatchObject({ userId: 'u1', positionMs: 10_000 })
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
    expect(prog).toEqual([
      'u1|arr-series:e:6|10000',
      'u1|folder:m:a|7000',
      'u2|folder:m:a|8000',
      'u3|folder:e:1|3000',
    ])
    expect(report.stores.progress).toEqual({ moved: 1, merged: 1, collisions: 1 })
    expect(
      logger.lines.some(
        (line) => line.tags['itemId'] === 'folder:m:a' && line.message.includes('progress kept'),
      ),
    ).toBe(true)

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
    // Per user: u9 already blocks the target (its row wins, the arr one is dropped); u1 had none there: copied.
    expect(blocks).toEqual(['u1|folder:m:a', 'u1|folder:s:show', 'u9|folder:m:a'])
    expect(report.stores.blocks).toEqual({ moved: 2, merged: 0, collisions: 1 })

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

  it('moves a chosen title to the adopted item, with what was read for it', async () => {
    await real.db.upsertMany(CHOSEN_MATCHES, ['itemId'], [chosen('arr-movies:m:1', 500)])
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      ROWS.filter((row) => row.id === 'arr-movies:m:1').map((row) =>
        asDb({ ...row, title: 'Quiet Orchard', tmdbId: 500 }),
      ),
    )
    await runArrImport(deps(), 'run')

    expect((await real.db.query(CHOSEN_MATCHES)).map((r) => r['itemId'])).toEqual(['folder:m:a'])
    const [movie] = await real.db.query(ITEMS, { where: { id: 'folder:m:a' } })
    expect(movie).toMatchObject({ title: 'Quiet Orchard', tmdbId: 500 })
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

  it('a title hidden from everybody by a row without a readable person stays hidden when it moves', async () => {
    await real.db.upsertMany(
      BLOCKS,
      ['userId', 'itemId'],
      [{ userId: '[]', itemId: 'arr-series:s:1', blockedAt: 5 }],
    )
    await runArrImport(deps(), 'run')
    const store = new LibraryStore(real.db, logger)
    expect(await store.getItem('anybody', 'folder:s:show')).toBeNull()
    expect(await store.getItem('anybody', 'folder:m:a')).not.toBeNull()
  })

  it('does not write back the match a choice replaced while it was running', async () => {
    let changed = false
    const change = async () => {
      if (changed) return
      changed = true
      const [target] = await real.db.query(ITEMS, { where: { id: 'folder:m:a' } })
      await real.db.upsertMany(ITEMS, ['id'], [{ ...target, tmdbId: 500, title: 'Quiet Orchard' }])
      await real.db.upsertMany(CHOSEN_MATCHES, ['itemId'], [chosen('folder:m:a', 500)])
    }
    // The choice lands once the import has read its rows and before it writes them.
    const db = new Proxy(real.db, {
      get(inner, key) {
        if (key !== 'query') return Reflect.get(inner, key).bind?.(inner) ?? Reflect.get(inner, key)
        return async (...args: Parameters<LibraryDb['query']>) => {
          const rows = await inner.query(...args)
          if (args[0] === MARKERS) await change()
          return rows
        }
      },
    })
    await runArrImport(deps({ db }), 'run')

    expect(await real.db.query(ITEMS, { where: { id: 'folder:m:a' } })).toMatchObject([
      { tmdbId: 500, title: 'Quiet Orchard' },
    ])
  })

  it('makes a choice asked while a pair is being moved wait for it', async () => {
    const gate = new MatchGate()
    let asked: Promise<void> | null = null
    const change = () =>
      gate.exclusive(async () => {
        const [target] = await real.db.query(ITEMS, { where: { id: 'folder:m:a' } })
        await real.db.upsertMany(ITEMS, ['id'], [{ ...target, tmdbId: 500 }])
      })
    const db = new Proxy(real.db, {
      get(inner, key) {
        if (key !== 'query') return Reflect.get(inner, key).bind?.(inner) ?? Reflect.get(inner, key)
        return async (...args: Parameters<LibraryDb['query']>) => {
          const rows = await inner.query(...args)
          // The read of every choice is the one made inside the move of a pair.
          if (args[0] === CHOSEN_MATCHES && args[1]?.whereIn === undefined && asked === null) {
            asked = change()
            await new Promise((done) => setTimeout(done, 30))
          }
          return rows
        }
      },
    })
    await runArrImport(deps({ db, gate }), 'run')
    await asked

    expect(asked).not.toBeNull()
    expect(await real.db.query(ITEMS, { where: { id: 'folder:m:a' } })).toMatchObject([
      { tmdbId: 500 },
    ])
  })

  it('leaves behind a choice made about another title than the arr row holds', async () => {
    const says = (tmdbId: number) => ({ tmdbId, tvdbId: null, title: 'x', year: null })
    const [listed] = await real.db.query(ITEMS, { where: { id: 'arr-movies:m:1' } })
    await real.db.upsertMany(ITEMS, ['id'], [{ ...listed, sourceSays: says(2) }])
    await real.db.upsertMany(
      CHOSEN_MATCHES,
      ['itemId'],
      [{ ...chosen('arr-movies:m:1', 500), sourceSays: says(1) }],
    )

    await runArrImport(deps(), 'run')

    expect(await ids(CHOSEN_MATCHES, 'itemId')).toEqual([])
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
    expect(report.dirsSkipped).toEqual({ trickplay: 1, onlineSubtitles: 0 })
    expect(
      logger.lines.some(
        (line) => line.tags['itemId'] === 'arr-series:e:1' && line.message.includes('dir left'),
      ),
    ).toBe(true)
  })

  const failingOn = (targetId: string): LibraryDb => ({
    ...real.db,
    upsertMany: async (collection, conflict, rows) => {
      if (collection === ITEMS && rows.some((row) => row['id'] === targetId))
        throw new Error('disk full')
      return real.db.upsertMany(collection, conflict, rows)
    },
  })

  it('a failure on an episode leaves the pairs not yet done untouched, and a rerun links the orphans by file', async () => {
    const report = await runArrImport(deps({ db: failingOn('folder:e:1') }), 'run')
    expect(report.progress).toMatchObject({
      total: 4,
      done: 2, // the movie, then the series pair (it runs before its episodes)
      stoppedAt: 'arr-series:e:1',
      error: 'disk full',
    })
    const remaining = await ids(ITEMS, 'id')
    expect(remaining).not.toContain('arr-series:s:1')
    for (const kept of ['arr-series:e:1', 'arr-series:e:2']) expect(remaining).toContain(kept)
    expect(await ids(MARKERS, 'itemId')).toContain('arr-series:e:1')
    const rerun = await runArrImport(deps(), 'run')
    expect(rerun.progress).toMatchObject({ total: 2, done: 2, error: null })
    expect(await ids(MARKERS, 'itemId')).toContain('folder:e:1')
    expect(await ids(ITEMS, 'id')).not.toContain('arr-series:e:2')
  })

  it('a failure right after the episodes would strand the series: the series pair runs first, so its state is safe', async () => {
    const report = await runArrImport(deps({ db: failingOn('folder:s:show') }), 'run')
    expect(report.progress).toMatchObject({ done: 1, stoppedAt: 'arr-series:s:1' })
    const rerun = await runArrImport(deps(), 'run')
    expect(rerun.progress).toMatchObject({ total: 3, done: 3, error: null })
    expect(await ids(ITEMS, 'id')).not.toContain('arr-series:s:1')
    const watch = (await real.db.query(WATCHLIST)).map((r) => `${r['userId']}|${r['itemId']}`)
    expect(watch).toContain('u1|folder:s:show')
    expect(watch).not.toContain('u1|arr-series:s:1')
  })

  it('refuses a second start while one is running, and logs it', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const slow: LibraryDb = {
      ...real.db,
      query: async (collection, filter) => {
        await gate
        return real.db.query(collection, filter)
      },
    }
    const controller = new ArrImportController(logger, () => 1)
    expect(controller.start('preview', [], deps({ db: slow }))).toEqual({ started: true })
    expect(controller.start('run', [], deps())).toMatchObject({
      started: false,
      reason: 'already-running',
    })
    expect(logger.lines.some((line) => line.message.includes('already running'))).toBe(true)
    release()
  })

  it('the browsed lists follow the import: a linked row leaves them, its target stays', async () => {
    const browser = new LibraryBrowser(store)
    const listed = async (): Promise<string[]> =>
      (await browser.browse('u5', { section: 'movies' })).items.map((item) => item.id)
    expect(await listed()).toContain('arr-movies:m:1')
    await runArrImport(deps(), 'run')
    const after = await listed()
    expect(after).not.toContain('arr-movies:m:1')
    expect(after).toContain('folder:m:a')
  })

  describe('each write to the items reaches the lists already read once', () => {
    const episodesNamed = async (browser: LibraryBrowser, name: string) =>
      (await browser.search('u5', name, undefined, undefined)).episodes.items.map((episode) => ({
        id: episode.id,
        seriesId: episode.seriesId,
      }))

    it('an empty episode kept for its history is found under the folder series', async () => {
      const browser = new LibraryBrowser(store)
      expect(await episodesNamed(browser, 'E6')).toEqual([
        { id: 'arr-series:e:6', seriesId: 'arr-series:s:1' },
      ])
      await runArrImport(deps(), 'run')
      expect(await episodesNamed(browser, 'E6')).toEqual([
        { id: 'arr-series:e:6', seriesId: 'folder:s:show' },
      ])
    })

    it('an empty episode with no history leaves the index', async () => {
      const cache = new LibraryIndexCache(real.db, logger, store.ageOf, () => clock)
      const held = async (): Promise<boolean> =>
        (await cache.current()).children.some((child) => child.id === 'arr-series:e:3')
      expect(await held()).toBe(true)
      await runArrImport(deps(), 'run')
      expect(await held()).toBe(false)
    })

    it('the target takes the later arrival: the list by date added moves it', async () => {
      await real.db.upsertMany(
        ITEMS,
        ['id'],
        [asDb(folder({ id: 'folder:m:mid', kind: 'movie', title: 'Mid', addedAt: 700 }))],
      )
      const browser = new LibraryBrowser(store)
      const byDate = async (): Promise<string[]> =>
        (
          await browser.browse('u5', {
            section: 'movies',
            sort: { by: 'added', direction: 'asc' },
          })
        ).items
          .map((item) => item.id)
          .filter((id) => id === 'folder:m:a' || id === 'folder:m:mid')
      expect(await byDate()).toEqual(['folder:m:a', 'folder:m:mid'])
      await runArrImport(deps(), 'run')
      expect(await byDate()).toEqual(['folder:m:mid', 'folder:m:a'])
    })
  })
})
