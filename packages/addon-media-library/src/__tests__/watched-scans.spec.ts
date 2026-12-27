/** The scans and the look at the folders as the addon wires them: real scans over a real database. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { type FilledFolders, type FolderLook, NO_FILLED_FOLDERS } from '../library-health.js'
import { LibraryStore } from '../library-store.js'
import type { ScanReport } from '../scan-controller.js'
import type { ScanDeps } from '../scanner.js'
import type { ResolvedSources } from '../settings.js'
import { createWatchedScans } from '../watched-scans.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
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

function wired(walk: ScanDeps['walk']) {
  const world: { films: FolderLook; filled: FilledFolders } = {
    films: FULL,
    filled: NO_FILLED_FOLDERS,
  }
  const reports: ScanReport[] = []
  const made = createWatchedScans({
    scan: { ...scanRig(real.db, logger).deps, walk },
    sources: async () => SOURCES,
    folders: {
      look: async (root) => (root === '/films' ? world.films : FULL),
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
