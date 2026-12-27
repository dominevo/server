import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AuditEvent } from '../audit-ledger.js'
import { LibraryStore } from '../library-store.js'
import { ScanController, type ScanReport } from '../scan-controller.js'
import { scanLibrary } from '../scanner.js'
import { ARR_SOURCES, arrAnswers, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

describe('scanLibrary over the real SQLite store', () => {
  let real: RealDb
  const logger = recordingLogger()

  beforeEach(async () => {
    real = await openRealDb()
    logger.lines.length = 0
    await new LibraryStore(real.db, logger).init()
  })
  afterEach(() => real.close())

  it('catalogues the arr structure, maps the arr path to the local one and probes each file once', async () => {
    const rig = scanRig(real.db, logger)
    const status = await scanLibrary(rig.deps, ARR_SOURCES)
    expect(status).toMatchObject({ items: 5, files: 2, probed: 2, reused: 0 })
    expect(rig.probed.toSorted()).toEqual([
      '/mnt/movies/Gamma (2019)/gamma.mkv',
      '/mnt/tv/Alpha/S01E01.mkv',
    ])
    const store = new LibraryStore(real.db, logger)
    const [pilot] = await store.queryItems({
      where: { id: 'arr-series:e:101' },
    })
    expect(pilot?.filePath).toBe('/mnt/tv/Alpha/S01E01.mkv')
    expect(pilot?.parentId).toBe('arr-series:s:1')
    expect(pilot?.posterSource).toBe('/MediaCover/1/101-720.jpg')
    const [uno] = await store.queryItems({ where: { id: 'arr-series:e:201' } })
    expect(uno?.posterSource).toBe('https://artworks.example.com/e/201.jpg')
  })

  it('names the items a scan inserted: an adopted title with an old source date is new, an unchanged one is not', async () => {
    const rig = scanRig(real.db, logger)
    const first: string[] = []
    // The arr says these titles were added in 2024; the scan clock is far later: they are still new to the library.
    await scanLibrary({ ...rig.deps, onInserted: (ids) => first.push(...ids) }, ARR_SOURCES)
    expect(first.toSorted()).toEqual(
      expect.arrayContaining(['arr-series:s:1', 'arr-series:e:101', 'arr-movies:m:7']),
    )
    expect(first).toHaveLength(5)
    const second: string[] = []
    await scanLibrary({ ...rig.deps, onInserted: (ids) => second.push(...ids) }, ARR_SOURCES)
    expect(second).toEqual([])
  })

  it('hands the controller follow-up work the scan start and the inserted ids', async () => {
    const rig = scanRig(real.db, logger)
    const reports: { startedAt: number; inserted: string[] }[] = []
    const done = new Promise<void>((resolve) => {
      const controller = new ScanController(
        rig.deps,
        async () => ARR_SOURCES,
        logger,
        async (report) => {
          reports.push({ startedAt: report.startedAt, inserted: [...report.inserted] })
          resolve()
        },
      )
      controller.start('manual')
    })
    await done
    expect(reports[0]?.inserted).toHaveLength(5)
    expect(reports[0]?.startedAt).toBeGreaterThan(0)
  })

  it.each([
    true,
    false,
  ])('tells the controller which folder was not read: complete %s', async (complete) => {
    const rig = scanRig(real.db, logger)
    const walk = async (root: string) => ({
      files: [],
      complete: complete || root === '/mnt/lib',
      unreadable: [],
    })
    const report = await new Promise<ScanReport>((resolve) => {
      const controller = new ScanController(
        { ...rig.deps, walk },
        async () => ({ ...ARR_SOURCES, folderRoots: ['/mnt/lib', '/mnt/other', '/mnt/last'] }),
        logger,
        async (done) => resolve(done),
      )
      controller.start('manual')
    })
    const unread = { kind: 'unread', root: '/mnt/other', dir: '/mnt/other' }
    expect(report.folders).toEqual(complete ? { kind: 'read' } : unread)
  })

  it('writes one start row and exactly one finish row with the scan counts', async () => {
    const rig = scanRig(real.db, logger)
    const events: AuditEvent[] = []
    const audit = {
      record: async (event: AuditEvent) => {
        events.push(event)
      },
    }
    const done = new Promise<void>((resolve) => {
      const controller = new ScanController(
        { ...rig.deps, audit },
        async () => ARR_SOURCES,
        logger,
        async () => resolve(),
      )
      controller.start('manual')
    })
    await done
    expect(events.filter((e) => e.action === 'scan-started')).toHaveLength(1)
    const finished = events.filter((e) => e.action === 'scan-finished')
    expect(finished).toHaveLength(1)
    expect(finished[0]).toMatchObject({
      outcome: 'ok',
      detail: { items: 5, files: 2, added: 5, updated: 0, pruned: 0, failed: 0 },
    })
  })

  it('does not probe an unchanged file again, and probes again the one whose mtime moved', async () => {
    const rig = scanRig(real.db, logger)
    await scanLibrary(rig.deps, ARR_SOURCES)
    rig.probed.length = 0

    const second = await scanLibrary(rig.deps, ARR_SOURCES)
    expect(rig.probed).toEqual([])
    expect(second).toMatchObject({ probed: 0, reused: 2 })

    rig.files.set('/mnt/tv/Alpha/S01E01.mkv', { size: 1000, mtimeMs: 99 })
    const third = await scanLibrary(rig.deps, ARR_SOURCES)
    expect(rig.probed).toEqual(['/mnt/tv/Alpha/S01E01.mkv'])
    expect(third).toMatchObject({ probed: 1, reused: 1 })
  })

  it('marks a probed field so an unchanged file keeps the OLD probe result', async () => {
    const rig = scanRig(real.db, logger)
    await scanLibrary(rig.deps, ARR_SOURCES)
    const store = new LibraryStore(real.db, logger)
    const before = await store.queryFiles({
      where: { path: '/mnt/tv/Alpha/S01E01.mkv' },
    })
    expect(before[0]?.container).toBe('probed:/mnt/tv/Alpha/S01E01.mkv')
    // a changed probe would now answer differently; an unchanged file must not ask
    const rig2 = {
      ...rig.deps,
      probe: async () => ({
        container: 'SHOULD-NOT-RUN',
        durationMs: 1,
        streams: [],
        chapters: [],
      }),
    }
    await scanLibrary(rig2, ARR_SOURCES)
    const after = await store.queryFiles({
      where: { path: '/mnt/tv/Alpha/S01E01.mkv' },
    })
    expect(after[0]?.container).toBe('probed:/mnt/tv/Alpha/S01E01.mkv')
  })

  it('keeps addedAt of an item the library already knew', async () => {
    const rig = scanRig(real.db, logger)
    await scanLibrary(rig.deps, ARR_SOURCES)
    const store = new LibraryStore(real.db, logger)
    const [first] = await store.queryItems({ where: { id: 'arr-movies:m:7' } })
    await scanLibrary(rig.deps, ARR_SOURCES)
    const [second] = await store.queryItems({
      where: { id: 'arr-movies:m:7' },
    })
    expect(second?.addedAt).toBe(first?.addedAt)
    expect(second?.seenAt).toBeGreaterThan(first?.seenAt ?? 0)
  })

  it('logs a skipped file with its reason and the item tag', async () => {
    const rig = scanRig(real.db, logger)
    rig.files.delete('/mnt/movies/Gamma (2019)/gamma.mkv')
    const status = await scanLibrary(rig.deps, ARR_SOURCES)
    expect(status.skipped).toBe(1)
    const line = logger.lines.find((entry) => entry.message.startsWith('file skipped'))
    expect(line?.tags).toEqual({ itemId: 'arr-movies:m:7' })
  })

  it('a failed source read prunes nothing; an empty answer over a held library prunes nothing', async () => {
    const rig = scanRig(real.db, logger)
    await scanLibrary(rig.deps, ARR_SOURCES)
    const store = new LibraryStore(real.db, logger)

    const failing = {
      ...rig.deps,
      arrFetch: async () => {
        throw new Error('connection refused')
      },
    }
    const failed = await scanLibrary(failing, ARR_SOURCES)
    expect(failed.lastError).toContain('connection refused')
    expect(await store.db.count('media-library:items')).toBe(5)

    const empty = { ...rig.deps, arrFetch: arrAnswers({ movies: [] }) }
    await scanLibrary(empty, { ...ARR_SOURCES, series: null })
    expect((await store.queryItems({ where: { id: 'arr-movies:m:7' } })).length).toBe(1)
  })

  it('removes an item its source no longer lists', async () => {
    const rig = scanRig(real.db, logger)
    await scanLibrary(rig.deps, ARR_SOURCES)
    const withoutGamma = {
      ...rig.deps,
      arrFetch: arrAnswers({
        movies: [{ id: 8, title: 'Delta', images: [], movieFile: null }],
      }),
    }
    await scanLibrary(withoutGamma, ARR_SOURCES)
    const store = new LibraryStore(real.db, logger)
    expect((await store.queryItems({ where: { id: 'arr-movies:m:7' } })).length).toBe(0)
    expect((await store.queryItems({ where: { id: 'arr-movies:m:8' } })).length).toBe(1)
  })

  it('an incomplete folder walk (an unreadable subdirectory) prunes nothing and logs the directory', async () => {
    const rig = scanRig(real.db, logger)
    const sources = { series: null, movies: null, folderRoots: ['/mnt/lib'] }
    const file = '/mnt/lib/Films/Zeta (2020)/zeta.mkv'
    rig.files.set(file, { size: 5, mtimeMs: 5 })
    const other = '/mnt/lib/Films/Eta (2021)/eta.mkv'
    rig.files.set(other, { size: 6, mtimeMs: 6 })
    const complete = {
      ...rig.deps,
      walk: async () => ({
        files: [{ path: file }],
        complete: true,
        unreadable: [],
      }),
    }
    await scanLibrary(complete, sources)
    const store = new LibraryStore(real.db, logger)
    const before = await store.queryItems({})
    expect(before.length).toBeGreaterThan(0)
    const partial = {
      ...rig.deps,
      walk: async () => ({
        files: [{ path: other }],
        complete: false,
        unreadable: [{ dir: '/mnt/lib/Films', reason: 'EACCES' }],
      }),
    }
    await scanLibrary(partial, sources)
    const after = new Set((await store.queryItems({})).map((item) => item.id))
    for (const item of before) expect(after.has(item.id)).toBe(true)
    const line = logger.lines.find((l) => l.message.includes('folder not readable'))
    expect(line).toBeDefined()
  })
})
