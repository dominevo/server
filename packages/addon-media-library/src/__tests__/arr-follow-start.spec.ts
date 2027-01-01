import { describe, expect, it } from 'vitest'
import type { ArrFetch } from '../arr-client.js'
import { ArrFollowImportController } from '../arr-follow-import-controller.js'
import type { FolderPinStore } from '../arr-follow-import.js'
import { startArrFollow, type ArrFollowKind } from '../arr-follow-start.js'
import type { FolderPinWrite } from '../folder-pins.js'
import { recordingLogger } from './helpers.js'

const SERIES = { baseUrl: 'http://series.invalid', apiKey: 'k1', pathFrom: '', pathTo: '' }
const MOVIES = { baseUrl: 'http://movies.invalid', apiKey: 'k2', pathFrom: '', pathTo: '' }
const HELD: readonly FolderPinWrite[] = [
  { path: '/lib/a', kind: 'series', tvdbId: 1, tmdbId: null },
  { path: '/lib/b', kind: 'movie', tvdbId: null, tmdbId: 2 },
]

interface Connections {
  readonly series: typeof SERIES | null
  readonly movies: typeof MOVIES | null
}

function rig(
  only: ArrFollowKind | undefined,
  connections: Connections = { series: SERIES, movies: MOVIES },
) {
  const asked: string[] = []
  const removed: string[] = []
  const get: ArrFetch = async (url) => {
    asked.push(url)
    return []
  }
  const folderPins: FolderPinStore = {
    held: async () => HELD,
    write: async () => undefined,
    remove: async (paths) => void removed.push(...paths),
  }
  const controller = new ArrFollowImportController(recordingLogger(), () => 1)
  const answer = startArrFollow(controller, 'run', only, {
    ...connections,
    get,
    folderPins,
    follows: {
      listFollowed: async () => [],
      follow: async () => undefined,
      followMovie: async () => undefined,
      lookupSeries: async () => ({ tmdbId: 1, title: 't', year: null, followed: false }),
    },
    logger: recordingLogger(),
    now: () => 1,
  })
  const done = async () => {
    await expect.poll(() => controller.status().running).toBe(false)
    return controller.status().report
  }
  return { answer, asked, removed, done }
}

describe('the follow import of one app', () => {
  it.each([
    ['series', 'series.invalid', '/lib/a', 'Sonarr', 'Radarr'],
    ['movie', 'movies.invalid', '/lib/b', 'Radarr', 'Sonarr'],
  ] as const)('%s reads, unpins and speaks of its own app only', async (only, host, path, own, other) => {
    const run = rig(only)
    expect(run.answer.message).toContain(own)
    expect(run.answer.message).not.toContain(other)
    const report = await run.done()
    expect(run.asked.every((url) => url.includes(host))).toBe(true)
    expect(run.removed).toEqual([path])
    const sources = report?.sources
    expect(only === 'series' ? sources?.series : sources?.movies).toBe('read')
    expect(only === 'series' ? sources?.movies : sources?.series).toBe('not-asked')
  })

  it.each([
    ['series', 'Sonarr', 'Radarr'],
    ['movie', 'Radarr', 'Sonarr'],
  ] as const)('%s with no connection names its own app', (only, own, other) => {
    const run = rig(only, {
      series: only === 'series' ? null : SERIES,
      movies: only === 'movie' ? null : MOVIES,
    })
    expect(run.answer).toMatchObject({ started: false, refused: 'no-arr-connection' })
    expect(run.answer.message).toContain(own)
    expect(run.answer.message).not.toContain(other)
  })

  it('both, when none is named', async () => {
    const run = rig(undefined)
    expect(run.answer.message).toContain('Sonarr')
    const report = await run.done()
    expect(report?.sources).toEqual({ series: 'read', movies: 'read' })
    expect(run.removed).toEqual(['/lib/a', '/lib/b'])
  })
})
