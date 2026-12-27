/** Whether the library can be read now: what is a problem, and what is only not known. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  type FilledFolders,
  type FolderLook,
  type LibraryHealthDeps,
  LibraryHealthReader,
  lookAtFolder,
} from '../library-health.js'
import { recordingLogger } from './helpers.js'

const room = { freeBytes: 1, totalBytes: 100 }
const fine: FolderLook = { isEmpty: false, device: 1, room }
const source = (host: string, pathTo = '') => ({
  baseUrl: `http://${host}`,
  apiKey: 'k',
  pathFrom: '',
  pathTo,
})
const folders = (...folderRoots: readonly string[]) => ({ series: null, movies: null, folderRoots })

function reader(over: Partial<LibraryHealthDeps> = {}, before: FilledFolders = {}) {
  const log = recordingLogger()
  let filled = before
  const deps: LibraryHealthDeps = {
    sources: async () => folders('/a'),
    arrFetch: async () => ({}),
    look: async () => fine,
    filled: {
      get: async () => filled,
      set: async (next) => {
        filled = next
      },
    },
    logger: log,
    ...over,
  }
  return { health: new LibraryHealthReader(deps), log, filled: () => filled }
}

it('asks only the sources that are on, and names the one that fails', async () => {
  const asked: string[] = []
  const { health } = reader({
    sources: async () => ({ ...folders(), series: source('one', '/shows'), movies: source('two') }),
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

it('a disk that is gone is a problem for as long as it is, also after scans', async () => {
  let look = fine
  const { health, filled } = reader({ look: async () => look })
  await health.observe()
  look = { isEmpty: true, device: 9, room: { freeBytes: 5, totalBytes: 50 } }
  const gone = [{ kind: 'folder', root: '/a', why: 'empty' }]
  expect(await health.read()).toMatchObject({ problems: gone, disks: [], titlesRead: false })
  await health.observe()
  expect((await health.read()).problems).toEqual(gone)
  look = { ...fine, device: 4 }
  expect((await health.read()).problems).toEqual([])
  expect(filled()).toEqual({ '/a': { device: 4, totalBytes: 100 } })
})

it.each([
  ['the same disk', { isEmpty: true, device: 1, room: null }],
  ['the same disk under another number', { isEmpty: true, device: 7, room }],
])('a folder emptied on purpose is no problem: %s', async (_what, emptied) => {
  const { health, filled } = reader(
    { look: async () => emptied },
    { '/a': { device: 1, totalBytes: 100 } },
  )
  expect(await health.read()).toMatchObject({ problems: [], titlesRead: true })
  expect(filled()).toEqual({})
})

it('an empty folder nobody saw anything in is no problem, and one not listed any more is forgotten', async () => {
  const { health, filled } = reader(
    { look: async () => ({ ...fine, isEmpty: true }) },
    { '/old': { device: 1, totalBytes: 100 } },
  )
  expect((await health.read()).problems).toEqual([])
  expect(filled()).toEqual({})
})

it('room that cannot be measured is no disk at all, and folders of one disk are one', async () => {
  const looks: Readonly<Record<string, FolderLook>> = {
    '/a': fine,
    '/b': fine,
    '/c': { ...fine, device: 2, room: null },
  }
  const { health, log } = reader({
    sources: async () => folders('/b', '/a', '/c', ' '),
    look: async (root) => looks[root] ?? Promise.reject(new Error(`asked for ${root}`)),
  })
  expect(await health.read()).toMatchObject({ problems: [], disks: [{ root: '/a', ...room }] })
  expect(log.lines.some(({ message }) => message.includes('cannot be measured'))).toBe(true)
})

it('while one folder hangs no other look is started, and the others are not known', async () => {
  const looked: string[] = []
  let answer: () => void = () => undefined
  const { health } = reader({
    sources: async () => folders('/a', '/b', '/c'),
    look: (root) => {
      looked.push(root)
      if (root !== '/b' || looked.length > 2) return Promise.resolve(fine)
      return new Promise((resolve) => {
        answer = () => resolve(fine)
      })
    },
    limit: (work) =>
      Promise.race([
        work,
        new Promise<never>((_resolve, reject) => {
          setTimeout(() => reject(new Error('no answer in time')), 20)
        }),
      ]),
  })
  const [first, second] = await Promise.all([health.read(), health.read()])
  const hangs = [{ kind: 'folder', root: '/b', why: 'unreadable' }]
  expect(first).toMatchObject({ problems: hangs, unknown: ['/c'], titlesRead: false })
  expect(second).toMatchObject({ problems: hangs, unknown: ['/a', '/c'] })
  expect(looked).toEqual(['/a', '/b'])
  answer()
  await Promise.resolve()
  expect(await health.read()).toMatchObject({ problems: [], unknown: [], titlesRead: true })
})

it('a videos folder that cannot be read is a problem, but holds no title', async () => {
  const { health } = reader({
    sources: async () => ({ ...folders('/a'), videoRoots: ['/clips'] }),
    look: async (root) => (root === '/a' ? fine : Promise.reject(new Error('gone'))),
  })
  const problems = [{ kind: 'folder', root: '/clips', why: 'unreadable' }]
  expect(await health.read()).toMatchObject({ problems, titlesRead: true })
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
