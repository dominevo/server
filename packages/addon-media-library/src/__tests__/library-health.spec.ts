/** Whether the library can be read now: what is a problem, and what is only not known. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  type FolderLook,
  type LibraryHealthDeps,
  LibraryHealthReader,
  lookAtFolder,
} from '../library-health.js'
import { LibraryStore } from '../library-store.js'
import { COLLECTIONS, FILES } from '../rows.js'
import { openRealDb, recordingLogger } from './helpers.js'

const room = { freeBytes: 1, totalBytes: 100 }
const fine: FolderLook = { isEmpty: false, device: 1, room }
const source = (host: string, pathTo = '') => ({
  baseUrl: `http://${host}`,
  apiKey: 'k',
  pathFrom: '',
  pathTo,
})

function reader(over: Partial<LibraryHealthDeps> = {}) {
  const log = recordingLogger()
  const health = new LibraryHealthReader({
    sources: async () => ({ series: null, movies: null, folderRoots: ['/a'] }),
    arrFetch: async () => ({}),
    look: async () => fine,
    holdsFilesIn: async () => true,
    logger: log,
    ...over,
  })
  return { health, log }
}

it('asks only the sources that are on, and names the one that fails', async () => {
  const asked: string[] = []
  const { health } = reader({
    sources: async () => ({
      series: source('one', '/shows'),
      movies: source('two'),
      folderRoots: [],
    }),
    arrFetch: async (url) => {
      asked.push(url)
      if (url.startsWith('http://two')) throw new Error('refused')
      return {}
    },
  })
  const { problems, disks } = await health.read()
  expect(problems).toEqual([{ kind: 'source', source: 'movies' }])
  expect(disks.map((d) => d.root)).toEqual(['/shows'])
  expect(asked).toHaveLength(2)
  const off = reader({ arrFetch: async () => Promise.reject(new Error('never asked')) })
  expect((await off.health.read()).problems).toEqual([])
})

it('an empty folder is a problem only when the library has files in it', async () => {
  const look = async () => ({ ...fine, isEmpty: true })
  const { health } = reader({ look })
  expect(await health.read()).toEqual({
    problems: [{ kind: 'folder', root: '/a', why: 'empty' }],
    disks: [],
  })
  expect((await reader({ look, holdsFilesIn: async () => false }).health.read()).problems).toEqual(
    [],
  )
})

it('room that cannot be measured is no disk at all, and folders of one disk are one', async () => {
  const looks: Readonly<Record<string, FolderLook>> = {
    '/a': fine,
    '/b': fine,
    '/c': { ...fine, device: 2, room: null },
  }
  const { health, log } = reader({
    sources: async () => ({ series: null, movies: null, folderRoots: ['/b', '/a', '/c', ' '] }),
    look: async (root) => looks[root] ?? Promise.reject(new Error(`asked for ${root}`)),
  })
  expect(await health.read()).toEqual({ problems: [], disks: [{ root: '/a', ...room }] })
  expect(log.lines.some(({ message }) => message.includes('cannot be measured'))).toBe(true)
})

it('a folder that never answers is a problem, and is not asked twice at once', async () => {
  let looks = 0
  const { health } = reader({
    look: () => {
      looks += 1
      return new Promise(() => undefined)
    },
    limit: async () => Promise.reject(new Error('no answer in time')),
  })
  const unreadable = [{ kind: 'folder', root: '/a', why: 'unreadable' }]
  expect((await health.read()).problems).toEqual(unreadable)
  expect((await health.read()).problems).toEqual(unreadable)
  expect(looks).toBe(1)
})

it('looks at real folders', async () => {
  const root = await mkdtemp(join(tmpdir(), 'library-health-'))
  try {
    await mkdir(join(root, 'empty'))
    await writeFile(join(root, 'empty', '.hidden'), '')
    expect(await lookAtFolder(join(root, 'empty'))).toMatchObject({ isEmpty: true })
    const look = await lookAtFolder(root)
    expect(look.isEmpty).toBe(false)
    expect(look.room?.totalBytes).toBeGreaterThan(0)
    await expect(lookAtFolder(join(root, 'none'))).rejects.toThrow()
  } finally {
    await rm(root, { recursive: true })
  }
})

it('knows whether the library has a file in a folder, not in one with a longer name', async () => {
  const real = await openRealDb()
  try {
    for (const declaration of COLLECTIONS) await real.db.declare(declaration)
    const store = new LibraryStore(
      real.db,
      recordingLogger(),
      () => 'en',
      () => 1,
    )
    await store.init()
    const file = { sizeBytes: 1, mtimeMs: 1, probedAt: 1, probeOk: false, streams: [] }
    await real.db.upsertMany(FILES, ['path'], [{ ...file, path: '/media/films-old/x/film' }])
    expect(await store.holdsFilesIn('/media/films-old')).toBe(true)
    expect(await store.holdsFilesIn('/media/')).toBe(true)
    expect(await store.holdsFilesIn('/media/films')).toBe(false)
  } finally {
    real.close()
  }
})
