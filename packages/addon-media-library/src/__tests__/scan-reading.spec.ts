/** What a scan says it could not read: every input whose failure would make a file look missing. */
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { ScanReading } from '../library-problems.js'
import { LibraryStore } from '../library-store.js'
import type { MetadataProvider } from '../metadata.js'
import { type ScanDeps, scanLibrary } from '../scanner.js'
import type { ResolvedSources } from '../settings.js'
import { ARR_SOURCES, arrAnswers, scanRig } from './fixtures.js'
import { openRealDb, type RealDb, recordingLogger } from './helpers.js'

const logger = recordingLogger()
const READ = { kind: 'read' }
let real: RealDb

beforeEach(async () => {
  real = await openRealDb()
  logger.lines.length = 0
  await new LibraryStore(real.db, logger).init()
})
afterEach(() => real.close())

async function reading(
  over: Partial<ScanDeps> = {},
  sources: ResolvedSources = ARR_SOURCES,
): Promise<ScanReading | undefined> {
  const said: ScanReading[] = []
  const onRead = (read: ScanReading) => said.push(read)
  await scanLibrary({ ...scanRig(real.db, logger).deps, ...over, onRead }, sources)
  return said[0]
}

const refusing =
  (path: string): ScanDeps['arrFetch'] =>
  async (url, key) => {
    if (url.includes(path)) throw new Error('401')
    return arrAnswers()(url, key)
  }

it.each([
  ['series', '/api/v3/series'],
  ['series', '/api/v3/episode?seriesId=2'],
  ['movies', '/api/v3/movie'],
])('an app that refuses is a source not read: %s, %s', async (source, path) => {
  expect(await reading()).toEqual({ folders: READ, unread: [] })
  expect(await reading({ arrFetch: refusing(path) })).toEqual({ folders: READ, unread: [source] })
  expect(await reading()).toEqual({ folders: READ, unread: [] })
})

it('an app that answers nothing while the library holds its titles was not read', async () => {
  const empty = { arrFetch: arrAnswers({ movies: [] }) }
  expect((await reading(empty))?.unread).toEqual([])
  await reading()
  expect((await reading(empty))?.unread).toEqual(['movies'])
})

it('names the folder the library lists and the one inside it that failed', async () => {
  const walk: ScanDeps['walk'] = async () => ({
    files: [],
    complete: false,
    unreadable: [{ dir: '/films/inner', reason: 'EACCES' }],
  })
  const sources = { ...ARR_SOURCES, folderRoots: ['/films'] }
  expect((await reading({ walk }, sources))?.folders).toEqual({
    kind: 'unread',
    root: '/films',
    dir: '/films/inner',
  })
})

const FILE = '/films/Quiet Lantern (2021)/lantern.mkv'
const provider = (identify: MetadataProvider['identify']): MetadataProvider => ({
  id: 'tmdb',
  kinds: ['movie'],
  identify,
  episodes: async () => [],
})

it('a title no provider answered for is not known; one a provider does not know is', async () => {
  const sources: ResolvedSources = { series: null, movies: null, folderRoots: ['/films'] }
  const walk: ScanDeps['walk'] = async () => ({
    files: [{ path: FILE }],
    complete: true,
    unreadable: [],
  })
  const unread = async (identify: MetadataProvider['identify']) =>
    (await reading({ walk, providers: [provider(identify)] }, sources))?.unread
  const down = async () => {
    throw new Error('503')
  }
  expect(await unread(down)).toEqual(['metadata'])
  expect(await unread(async () => null)).toEqual([])
  expect(await unread(down)).toEqual([])
})
