/** The days the calendar of Media counts in, and what a release says beside its calendar entry. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FollowService } from '../follow-service.js'
import { COLLECTIONS, FOLLOWED } from '../rows.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const savedZone = process.env['TZ']
let real: RealDb
let service: FollowService
let clock: number

const movie = (tmdbId: number, releaseDate: string): Record<string, unknown> => ({
  id: `tmdb-movie:${String(tmdbId)}`,
  tmdbId,
  title: `movie ${String(tmdbId)}`,
  year: 2026,
  fromSeason: 1,
  createdAt: 1,
  kind: 'movie',
  homeDate: releaseDate,
})

beforeEach(async () => {
  // A zone with clock changes: Sunday 1 November 2026 has 25 hours, Sunday 8 March 2026 has 23.
  process.env['TZ'] = 'America/New_York'
  real = await openRealDb()
  for (const declaration of COLLECTIONS) await real.db.declare(declaration)
  service = new FollowService({
    db: real.db,
    logger: recordingLogger(),
    now: () => clock,
    tmdb: async () => null,
    seriesRoots: async () => [],
    movieRoots: async () => [],
    tmdbClient: async () => null,
    libraryRoots: async () => [],
    rescan: () => true,
  })
})
afterEach(() => {
  service.dispose()
  real.close()
  if (savedZone === undefined) delete process.env['TZ']
  else process.env['TZ'] = savedZone
})

describe('the calendar counts days, not blocks of 24 hours', () => {
  const datesOf = async (days: number): Promise<readonly string[]> =>
    (await service.calendar({ days })).map((entry) =>
      entry.kind === 'movie' ? entry.releaseDate : entry.airDate,
    )

  it('tomorrow is there early on a day of 25 hours', async () => {
    await real.db.upsertMany(FOLLOWED, ['id'], [movie(1, '2026-11-02'), movie(2, '2026-11-03')])
    clock = new Date(2026, 10, 1, 0, 15).getTime()
    expect(await datesOf(1)).toEqual(['2026-11-02'])
  })

  it('the day after tomorrow is not there late on the eve of a day of 23 hours', async () => {
    await real.db.upsertMany(FOLLOWED, ['id'], [movie(1, '2026-03-08'), movie(2, '2026-03-09')])
    clock = new Date(2026, 2, 7, 23, 30).getTime()
    expect(await datesOf(1)).toEqual(['2026-03-08'])
  })
})
