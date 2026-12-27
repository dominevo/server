/** The scans and the look at the folders as the addon wires them: real scans over a real database. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { type FilledFolders, type FolderLook, NO_FILLED_FOLDERS } from '../library-health.js'
import { LibraryStore } from '../library-store.js'
import type { ScanReport } from '../scan-controller.js'
import type { ScanDeps } from '../scanner.js'
import type { ResolvedSources } from '../settings.js'
import { createWatchedScans } from '../watched-scans.js'
import { ARR_SOURCES, arrAnswers, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const FULL: FolderLook = { isEmpty: false, device: 1, room: { freeBytes: 1, totalBytes: 100 } }
const AWAY: FolderLook = { isEmpty: true, device: 7, room: { freeBytes: 1, totalBytes: 50 } }
const SOURCES: ResolvedSources = {
  ...ARR_SOURCES,
  series: null,
  movies: null,
  folderRoots: ['/films'],
  videoRoots: ['/clips'],
}
const logger = recordingLogger()
let real: RealDb

beforeEach(async () => {
  real = await openRealDb()
  logger.lines.length = 0
  await new LibraryStore(real.db, logger).init()
})
afterEach(() => real.close())

const ALL_READ: ScanDeps['walk'] = async () => ({ files: [], complete: true, unreadable: [] })

function wired(
  walk: ScanDeps['walk'],
  over: Partial<ScanDeps> = {},
  sources: ResolvedSources = SOURCES,
) {
  const world: { films: FolderLook; clips: FolderLook; filled: FilledFolders } = {
    films: FULL,
    clips: FULL,
    filled: NO_FILLED_FOLDERS,
  }
  const reports: ScanReport[] = []
  const made = createWatchedScans({
    scan: { ...scanRig(real.db, logger).deps, walk, ...over },
    sources: async () => sources,
    folders: {
      look: async (root) => (root === '/films' ? world.films : world.clips),
      filled: {
        get: async () => world.filled,
        set: async (next) => {
          world.filled = next
        },
      },
    },
    afterScan: async (report) => {
      reports.push(report)
    },
  })
  /** Until so many scans are over, with the look that follows each. */
  const scans = (count: number) => vi.waitFor(() => expect(reports).toHaveLength(count))
  return { ...made, world, reports, over: scans }
}

it('a videos folder the scan could not read keeps the titles from being known, by its name', async () => {
  let isRead = false
  const { scans, health, over } = wired(async (root) => ({
    files: [],
    complete: root === '/films' || isRead,
    unreadable: [],
  }))
  scans.start('manual')
  await over(1)
  expect((await health.read()).titlesBlock).toEqual({ root: '/clips', why: 'unwalked' })
  isRead = true
  scans.start('manual')
  await over(2)
  expect((await health.read()).titlesBlock).toBeNull()
})

it('a folder that is back starts a scan, and its titles are known once that is over', async () => {
  const { scans, health, world, over } = wired(async () => ({
    files: [],
    complete: true,
    unreadable: [],
  }))
  scans.start('manual')
  await over(1)
  world.films = AWAY
  expect((await health.read()).titlesBlock).toEqual({ root: '/films', why: 'gone' })
  world.films = FULL
  expect((await health.read()).titlesBlock).toEqual({ root: '/films', why: 'unscanned' })
  await over(2)
  expect(logger.lines.map(({ meta }) => meta?.['reason'])).toContain('folder-back')
  expect((await health.read()).titlesBlock).toBeNull()
})

it('an app that refuses the hub keeps the titles from being known, by its name, until a good scan', async () => {
  let isRefused = true
  const answers = arrAnswers()
  const arrFetch: ScanDeps['arrFetch'] = async (url, key) => {
    if (isRefused && url.endsWith('/api/v3/series')) throw new Error('401')
    return answers(url, key)
  }
  const sources = { ...SOURCES, series: ARR_SOURCES.series, movies: ARR_SOURCES.movies }
  const { scans, health, over } = wired(ALL_READ, { arrFetch }, sources)
  const refused = { root: null, why: 'seriesUnread' }
  scans.start('timer')
  await over(1)
  expect(await health.read()).toMatchObject({ titlesBlock: refused, isScanHiccup: true })
  scans.start('timer')
  await over(2)
  expect(await health.read()).toMatchObject({ titlesBlock: refused, isScanHiccup: false })
  isRefused = false
  scans.start('timer')
  await over(3)
  expect(await health.read()).toMatchObject({ titlesBlock: null, isScanHiccup: false })
})

it('a videos folder that is back is scanned without a timer', async () => {
  let isAway = true
  const { scans, health, over, world } = wired(async (root) => ({
    files: [],
    complete: root === '/films' || !isAway,
    unreadable: [],
  }))
  world.clips = AWAY
  world.filled = {
    ...NO_FILLED_FOLDERS,
    folders: { '/clips': { disk: { device: 1, totalBytes: 100 } } },
  }
  scans.start('manual')
  await over(1)
  expect((await health.read()).titlesBlock).toEqual({ root: '/clips', why: 'unwalked' })
  isAway = false
  world.clips = FULL
  await health.read()
  await over(2)
  expect((await health.read()).titlesBlock).toBeNull()
})
