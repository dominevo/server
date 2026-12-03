import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { loadPins, writePins } from '../pins.js'
import { PlexClient } from '../plex-client.js'
import { PlexImportController, type PlexImportDeps, runPlexImport } from '../plex-import.js'
import { ITEMS, PINS, PROGRESS } from '../rows.js'
import { FRIEND_TOKEN, OUR_ITEMS, OWNER_TOKEN, PLEX_BASE, asDb, fakePlex } from './plex-fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const USERS = [
  { id: 'u-olivia', username: 'Olivia' },
  { id: 'u-frank', username: 'frank@example.com' },
  { id: 'u-kid', username: 'kidz' },
]

describe('Plex import', () => {
  let real: RealDb
  let store: LibraryStore
  const logger = recordingLogger()
  let clock = 1_900_000_000_000

  const deps = (over: Partial<PlexImportDeps> = {}, plex = fakePlex()): PlexImportDeps => ({
    plex: new PlexClient({ baseUrl: PLEX_BASE, token: OWNER_TOKEN }, plex.http),
    store,
    db: real.db,
    listUsers: async () => USERS,
    pathFrom: '/data',
    pathTo: '/mnt',
    userMap: 'kid = kidz',
    logger,
    now: () => (clock += 1),
    ...over,
  })

  beforeEach(async () => {
    real = await openRealDb()
    logger.lines.length = 0
    store = new LibraryStore(real.db, logger)
    await store.init()
    await real.db.upsertMany(ITEMS, ['id'], OUR_ITEMS.map(asDb))
  })
  afterEach(() => real.close())

  const progressCount = () => real.db.count(PROGRESS)

  it('a preview reports per user and writes NOTHING', async () => {
    const report = await runPlexImport(deps(), 'preview')
    expect(await progressCount()).toBe(0)
    expect((await loadPins(real.db, () => {})).size).toBe(0)
    const olivia = report.users.find((u) => u.plexUser === 'olivia')
    expect(olivia).toMatchObject({
      dominevoUser: 'Olivia',
      skipped: null,
      applied: 6,
      watched: 4,
      inProgress: 2,
      unmatched: 2,
    })
    expect(report.pins).toBeGreaterThan(0)
    expect(report.catalog.unmatchedTitles).toContain('Stranger Cut (2000)')
  })

  it("a run writes progress on Plex's clock and pins ids; unmatched users are listed with a reason", async () => {
    const report = await runPlexImport(deps(), 'run')
    const olivia = await store.getProgress('u-olivia', 'm2')
    expect(olivia).toMatchObject({
      positionMs: 1_500_000,
      durationMs: 6_000_000,
      watched: false,
      updatedAt: 1_700_000_100_000,
    })
    expect(await store.getProgress('u-olivia', 'm1')).toMatchObject({
      watched: true,
      positionMs: 7_200_000,
    })
    expect(await store.getProgress('u-frank', 'm1')).toMatchObject({
      watched: true,
    })
    const skipped = Object.fromEntries(report.users.map((u) => [u.plexUser, u.skipped]))
    expect(skipped['olivia']).toBeNull()
    expect(skipped['Frank']).toBeNull() // the Plex email equals the Dominevo username
    expect(skipped['nobody']).toContain('no Dominevo user')
    expect(skipped['Locked']).toContain('PIN')
    const pins = await loadPins(real.db, () => {})
    expect(pins.get('s1')).toMatchObject({ tmdbId: 5555 })
  })

  it('running again changes nothing, and a newer Dominevo position survives', async () => {
    await runPlexImport(deps(), 'run')
    // the user watched further in Dominevo after Plex's last view
    await store.setProgress('u-olivia', {
      itemId: 'm2',
      positionMs: 4_000_000,
      durationMs: 6_000_000,
      updatedAt: 1_900_000_000_500,
    })
    const second = await runPlexImport(deps(), 'run')
    expect(await store.getProgress('u-olivia', 'm2')).toMatchObject({
      positionMs: 4_000_000,
    })
    const olivia = second.users.find((u) => u.plexUser === 'olivia')
    expect(olivia?.applied).toBe(0)
    expect(olivia?.keptNewer).toBeGreaterThan(0)
  })

  it('never lets a token reach a log line or the failure it reports', async () => {
    await runPlexImport(deps(), 'run')
    const text = JSON.stringify(logger.lines)
    for (const secret of [OWNER_TOKEN, FRIEND_TOKEN]) expect(text).not.toContain(secret)

    const controller = new PlexImportController(logger, () => 1)
    const failing = fakePlex({ failUsers: true })
    controller.start('run', () => deps({}, failing), [OWNER_TOKEN])
    for (let i = 0; i < 50 && controller.status().running; i += 1)
      await new Promise((r) => setTimeout(r, 10))
    const status = controller.status()
    expect(status.error).not.toBeNull()
    expect(JSON.stringify([status, logger.lines])).not.toContain(OWNER_TOKEN)
  })

  it('runs one import at a time', async () => {
    const controller = new PlexImportController(logger, () => 1)
    expect(controller.start('preview', () => deps(), [OWNER_TOKEN])).toBe(true)
    expect(controller.start('preview', () => deps(), [OWNER_TOKEN])).toBe(false)
    for (let i = 0; i < 100 && controller.status().running; i += 1)
      await new Promise((r) => setTimeout(r, 10))
    expect(controller.status().report?.mode).toBe('preview')
  })

  it('a re-run drops the Plex pin that no longer applies and never a manual one', async () => {
    const stale = { tvdbId: null, tmdbId: 1, imdbId: null }
    for (const source of ['plex', 'manual'] as const)
      await writePins(real.db, source, [{ itemId: 'm3', kind: 'movie', ids: stale }], 1)
    await runPlexImport(deps(), 'preview')
    expect(await real.db.count(PINS)).toBe(2) // a preview writes nothing
    await runPlexImport(deps(), 'run')
    const left = await real.db.query(PINS, { where: { itemId: 'm3' } })
    expect(left.map((row) => row.source)).toEqual(['manual'])
  })
})
