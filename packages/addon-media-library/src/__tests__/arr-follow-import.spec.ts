import { describe, expect, it } from 'vitest'
import type { ArrFetch } from '../arr-client.js'
import { ArrFollowImportController } from '../arr-follow-import-controller.js'
import {
  ARR_FOLLOW_LISTED,
  monitorRuleOf,
  runArrFollowImport,
  type ArrFollowDeps,
  type FollowImportTarget,
} from '../arr-follow-import.js'
import { recordingLogger } from './helpers.js'

const SONARR = { baseUrl: 'http://sonarr.example', apiKey: 'k1', pathFrom: '', pathTo: '' }
const RADARR = { baseUrl: 'http://radarr.example', apiKey: 'k2', pathFrom: '', pathTo: '' }

const seasons = (flags: Record<number, boolean>) =>
  Object.entries(flags).map(([seasonNumber, monitored]) => ({
    seasonNumber: Number(seasonNumber),
    monitored,
  }))

describe('the Sonarr season flags map onto the follow monitor rule', () => {
  it('every season monitored (specials ignored) follows all', () => {
    expect(monitorRuleOf(seasons({ 0: false, 1: true, 2: true }))).toMatchObject({
      rule: 'all',
      fromSeason: 1,
    })
    expect(monitorRuleOf([])).toMatchObject({ rule: 'all', fromSeason: 1 })
  })
  it('the first monitored season N, with every later one monitored, follows from season N', () => {
    expect(monitorRuleOf(seasons({ 1: false, 2: false, 3: true, 4: true }))).toMatchObject({
      rule: 'from-season',
      fromSeason: 3,
    })
  })
  it('a hole after the first monitored season is approximated from that season, and said so', () => {
    const rule = monitorRuleOf(seasons({ 1: false, 2: true, 3: false, 4: true }))
    expect(rule).toMatchObject({ rule: 'from-season', fromSeason: 2 })
    expect(rule.note).toMatch(/season 3/)
  })
  it('no season monitored is future only: from the season after the last one', () => {
    expect(monitorRuleOf(seasons({ 1: false, 2: false }))).toMatchObject({
      rule: 'future-only',
      fromSeason: 3,
    })
  })
})

interface Rig {
  readonly deps: ArrFollowDeps
  readonly calls: string[]
  readonly followed: Map<string, { kind: 'series' | 'movie'; tmdbId: number; fromSeason: number }>
}

function rig(
  answers: { series?: unknown; movies?: unknown },
  options: { series?: boolean; movies?: boolean; held?: Rig['followed'] } = {},
): Rig {
  const calls: string[] = []
  const followed = options.held ?? new Map()
  const get: ArrFetch = async (url, apiKey) => {
    calls.push(`GET ${url} ${apiKey}`)
    if (url.endsWith('/api/v3/series')) return answers.series ?? []
    if (url.endsWith('/api/v3/movie')) return answers.movies ?? []
    throw new Error(`unexpected ${url}`)
  }
  const target: FollowImportTarget = {
    listFollowed: async () =>
      [...followed.entries()].map(([id, f]) => ({
        kind: f.kind,
        id,
        tmdbId: f.tmdbId,
      })),
    follow: async (input) => {
      calls.push(`follow ${input.tmdbId} from ${input.fromSeason}`)
      followed.set(`tmdb:${input.tmdbId}`, { kind: 'series', ...input })
    },
    followMovie: async (input) => {
      calls.push(`followMovie ${input.tmdbId}`)
      followed.set(`tmdb-movie:${input.tmdbId}`, {
        kind: 'movie',
        tmdbId: input.tmdbId,
        fromSeason: 1,
      })
    },
    lookupSeries: async ({ tvdbId }) => {
      calls.push(`lookupSeries ${tvdbId}`)
      if (tvdbId === 999) throw new Error('tvdb-not-found: TMDB knows no series for TVDB 999')
      const tmdbId = 5000 + tvdbId
      return {
        tmdbId,
        title: `Resolved ${tvdbId}`,
        year: 2020,
        followed: [...followed.values()].some((f) => f.kind === 'series' && f.tmdbId === tmdbId),
      }
    },
  }
  return {
    calls,
    followed,
    deps: {
      series: options.series === false ? null : SONARR,
      movies: options.movies === false ? null : RADARR,
      get,
      follows: target,
      logger: recordingLogger(),
      now: () => 1,
    },
  }
}

const show = (over: Record<string, unknown>) => ({
  id: 1,
  title: 'Show',
  year: 2020,
  monitored: true,
  images: [],
  seasons: [],
  ...over,
})
const film = (over: Record<string, unknown>) => ({
  id: 1,
  title: 'Film',
  year: 2021,
  monitored: true,
  images: [],
  ...over,
})

describe('import follows from Sonarr and Radarr', () => {
  const answers = {
    series: [
      show({
        id: 1,
        title: 'By TMDB',
        tmdbId: 11,
        tvdbId: 1,
        seasons: seasons({ 1: true, 2: true }),
      }),
      show({ id: 2, title: 'By TVDB', tvdbId: 22, seasons: seasons({ 1: false, 2: true }) }),
      show({ id: 3, title: 'Held', tmdbId: 33, seasons: seasons({ 1: true }) }),
      show({ id: 4, title: 'Unknown', tvdbId: 999 }),
      show({ id: 5, title: 'Unmonitored', tmdbId: 55, monitored: false }),
      show({ id: 6, title: 'No ids' }),
    ],
    movies: [
      film({ id: 1, title: 'Wanted film', tmdbId: 101 }),
      film({ id: 2, title: 'Held film', tmdbId: 102 }),
      film({ id: 3, title: 'Unmonitored film', tmdbId: 103, monitored: false }),
      film({ id: 4, title: 'No id film' }),
    ],
  }
  const held = () =>
    new Map<string, { kind: 'series' | 'movie'; tmdbId: number; fromSeason: number }>([
      ['tmdb:33', { kind: 'series', tmdbId: 33, fromSeason: 4 }],
      ['tmdb-movie:102', { kind: 'movie', tmdbId: 102, fromSeason: 1 }],
    ])

  it('a preview reports what would be followed and writes nothing', async () => {
    const r = rig(answers, { held: held() })
    const report = await runArrFollowImport(r.deps, 'preview')
    expect(r.calls.filter((c) => c.startsWith('follow'))).toEqual([])
    expect(r.followed.size).toBe(2)
    expect(report.series.followed.count).toBe(2)
    expect(report.series.followed.listed.map((e) => [e.title, e.detail])).toEqual([
      ['By TMDB', 'all seasons'],
      ['By TVDB', 'from season 2'],
    ])
    expect(report.movies.followed.listed.map((e) => e.title)).toEqual(['Wanted film'])
  })

  it('a run follows each monitored title once, with the mapped rule, and never touches a held follow', async () => {
    const r = rig(answers, { held: held() })
    const report = await runArrFollowImport(r.deps, 'run')
    expect(r.calls.filter((c) => !c.startsWith('GET'))).toEqual([
      'follow 11 from 1',
      'lookupSeries 22',
      'follow 5022 from 2',
      'lookupSeries 999',
      'followMovie 101',
    ])
    // The held series keeps the season it was followed from.
    expect(r.followed.get('tmdb:33')?.fromSeason).toBe(4)
    expect(report.series).toMatchObject({
      read: 5,
      followed: { count: 2 },
      alreadyFollowed: { count: 1, listed: [{ title: 'Held' }] },
      unresolved: { count: 2 },
    })
    expect(report.series.unresolved.listed.map((e) => e.title)).toEqual(['Unknown', 'No ids'])
    expect(report.series.unresolved.listed[0]?.detail).toMatch(/tvdb-not-found/)
    expect(report.series.unresolved.listed[1]?.detail).toMatch(/no TMDB or TVDB id/)
    expect(report.movies).toMatchObject({
      read: 3,
      followed: { count: 1 },
      alreadyFollowed: { count: 1, listed: [{ title: 'Held film' }] },
      unresolved: { count: 1 },
    })
  })

  it('runs again as a no-op: everything is already followed', async () => {
    const r = rig(answers, { held: held() })
    await runArrFollowImport(r.deps, 'run')
    const before = r.calls.filter((c) => c.startsWith('follow')).length
    const again = await runArrFollowImport(r.deps, 'run')
    expect(r.calls.filter((c) => c.startsWith('follow')).length).toBe(before)
    expect(again.series.followed.count).toBe(0)
    expect(again.series.alreadyFollowed.count).toBe(3)
    expect(again.movies.alreadyFollowed.count).toBe(2)
  })

  it('names at most 50 titles per bucket and counts all of them', async () => {
    const many = Array.from({ length: ARR_FOLLOW_LISTED + 30 }, (_, i) =>
      film({ id: i, title: `Film ${i}`, tmdbId: 1000 + i }),
    )
    const r = rig({ movies: many })
    const report = await runArrFollowImport(r.deps, 'preview')
    expect(report.movies.followed.count).toBe(ARR_FOLLOW_LISTED + 30)
    expect(report.movies.followed.listed).toHaveLength(ARR_FOLLOW_LISTED)
  })

  it('reads a source that is not configured as skipped, and sends the key in the header call only', async () => {
    const r = rig(answers, { series: false })
    const report = await runArrFollowImport(r.deps, 'preview')
    expect(report.series.read).toBe(0)
    expect(report.sources).toEqual({ series: 'not-configured', movies: 'read' })
    expect(r.calls.some((c) => c.includes('sonarr'))).toBe(false)
  })
})

describe('the follow import controller', () => {
  it('refuses with no connection, then runs in the background and reports; one at a time', async () => {
    const logger = recordingLogger()
    const controller = new ArrFollowImportController(logger, () => 5)
    const none = rig({}, { series: false, movies: false })
    expect(controller.start('run', none.deps)).toEqual({
      started: false,
      reason: 'no-arr-connection',
    })
    const r = rig({ movies: [film({ tmdbId: 7 })] })
    expect(controller.start('run', r.deps)).toEqual({ started: true })
    expect(controller.start('run', r.deps)).toEqual({ started: false, reason: 'already-running' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const status = controller.status()
    expect(status.running).toBe(false)
    expect(status.mode).toBe('run')
    expect(status.report?.movies.followed.count).toBe(1)
  })
})
