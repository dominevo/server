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
  NO_FILLED_FOLDERS,
} from '../library-health.js'
import type { ScanFolders, ScanSource } from '../library-problems.js'
import type { ScanReason } from '../scan-controller.js'
import { recordingLogger } from './helpers.js'

const room = { freeBytes: 1, totalBytes: 100 }
const fine: FolderLook = { isEmpty: false, device: 1, room }
const source = (host: string, pathTo = '') => ({
  baseUrl: `http://${host}`,
  apiKey: 'k',
  pathFrom: '',
  pathTo,
})
const DAY = 86_400_000
const block = (why: string, root = '/a') => ({ root, why })
const unread = (dir: string, root = '/a'): ScanFolders => ({ kind: 'unread', root, dir })
const folders = (...folderRoots: readonly string[]) => ({ series: null, movies: null, folderRoots })

function reader(over: Partial<LibraryHealthDeps> = {}, before: FilledFolders['folders'] = {}) {
  const log = recordingLogger()
  let filled: FilledFolders = { ...NO_FILLED_FOLDERS, folders: before }
  const clock = { now: 1000 }
  const rescans: number[] = []
  const reasons: ScanReason[] = []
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
    rescan: (reason) => {
      rescans.push(clock.now)
      reasons.push(reason)
    },
    now: () => clock.now,
    logger: log,
    ...over,
  }
  const health = new LibraryHealthReader(deps)
  /** A scan that began `ago` before now is over. */
  const scanned = (
    ago = 0,
    folders: ScanFolders = { kind: 'read' },
    unread: readonly ScanSource[] = [],
    reason: ScanReason = 'timer',
  ) => health.observe({ startedAt: clock.now - ago, reason, folders, unread })
  return { health, scanned, clock, rescans, reasons, log, filled: () => filled.folders }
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
  const { health, scanned, filled } = reader({ look: async () => look })
  await scanned()
  look = { isEmpty: true, device: 9, room: { freeBytes: 5, totalBytes: 50 } }
  const gone = [{ kind: 'folder', root: '/a', why: 'gone' }]
  expect(await health.read()).toMatchObject({
    problems: gone,
    disks: [],
    titlesBlock: block('gone'),
  })
  await scanned()
  expect((await health.read()).problems).toEqual(gone)
  look = { ...fine, device: 4 }
  expect((await health.read()).problems).toEqual([])
  await scanned()
  expect(filled()).toEqual({ '/a': { disk: { device: 4, totalBytes: 100 } } })
})

const ON_ONE = { '/a': { disk: { device: 1, totalBytes: 100 } } }

it.each([
  ['its size is not known', { isEmpty: true, device: 1, room: null }],
  ['its size moved a little', { isEmpty: true, device: 1, room: { ...room, totalBytes: 97 } }],
])('a folder emptied on purpose is no problem: %s', async (_what, emptied) => {
  const { health, filled } = reader({ look: async () => emptied }, ON_ONE)
  expect(await health.read()).toMatchObject({ problems: [], titlesBlock: null })
  expect(filled()).toEqual({})
})

it.each([
  [
    'the same number, another size',
    'gone',
    { isEmpty: true, device: 1, room: { ...room, totalBytes: 50 } },
  ],
  ['another number, the same size', 'empty', { isEmpty: true, device: 7, room }],
  [
    'another number and size',
    'gone',
    { isEmpty: true, device: 7, room: { ...room, totalBytes: 50 } },
  ],
  ['another number, a size not known', 'empty', { isEmpty: true, device: 7, room: null }],
])('an empty folder that may be on another disk is a problem: %s', async (_what, why, look) => {
  const { health } = reader({ look: async () => look }, ON_ONE)
  expect(await health.read()).toMatchObject({
    problems: [{ kind: 'folder', root: '/a', why }],
    titlesBlock: block(why),
  })
})

it('an empty folder keeps the titles from being known for six days, not for ever', async () => {
  const { health, clock } = reader(
    { look: async () => ({ ...fine, isEmpty: true, device: 7 }) },
    ON_ONE,
  )
  await health.read()
  clock.now += 5 * DAY
  expect((await health.read()).titlesBlock).toEqual(block('empty'))
  clock.now += DAY
  const { problems, titlesBlock } = await health.read()
  expect(problems).toHaveLength(1)
  expect(titlesBlock).toBeNull()
})

it('a folder whose disk is really away keeps the titles from being known for as long as it is', async () => {
  const away = { isEmpty: true, device: 7, room: { ...room, totalBytes: 50 } }
  const { health, clock } = reader({ look: async () => away }, ON_ONE)
  await health.read()
  clock.now += 30 * DAY
  expect((await health.read()).titlesBlock).toEqual(block('gone'))
})

it('after a scan that did not read every folder no title is known, until one does', async () => {
  const { health, scanned } = reader()
  await scanned(0, unread('/clips', '/clips'))
  expect((await health.read()).titlesBlock).toEqual(block('unwalked', '/clips'))
  await scanned(0, { kind: 'failed' })
  expect((await health.read()).titlesBlock).toEqual({ root: null, why: 'failed' })
  await scanned()
  expect((await health.read()).titlesBlock).toBeNull()
})

it('a source the last scan could not read is named, after a folder and only while it is on', async () => {
  let sources = { ...folders('/a'), series: source('one'), movies: source('two') }
  const { health, scanned } = reader({ sources: async () => sources })
  const why = async () => (await health.read()).titlesBlock?.why
  await scanned(0, { kind: 'read' }, ['series', 'movies'])
  expect((await health.read()).titlesBlock).toEqual({ root: null, why: 'seriesUnread' })
  sources = { ...sources, series: source('one'), folderRoots: [] }
  expect(await why()).toBe('seriesUnread')
  const off = reader({ sources: async () => ({ ...folders(), movies: source('two') }) })
  await off.scanned(0, { kind: 'read' }, ['series', 'movies'])
  expect((await off.health.read()).titlesBlock?.why).toBe('moviesUnread')
  await off.scanned(0, { kind: 'read' }, ['series'])
  expect((await off.health.read()).titlesBlock).toBeNull()
  await scanned(0, { kind: 'read' }, ['metadata'])
  expect(await why()).toBe('titlesUnnamed')
  sources = { ...sources, folderRoots: ['/a'] }
  await scanned(0, unread('/a'), ['series'])
  expect(await why()).toBe('unwalked')
  await scanned()
  expect(await why()).toBeUndefined()
})

it('one scan alone is a hiccup: the next one of its own accord has to say the same', async () => {
  const { health, scanned } = reader({
    sources: async () => ({ ...folders('/a'), series: source('one') }),
  })
  const isHiccup = async () => (await health.read()).isScanHiccup
  await scanned(0, unread('/a'))
  expect(await isHiccup()).toBe(true)
  await scanned(0, unread('/a'), [], 'folder-back')
  expect(await isHiccup()).toBe(true)
  await scanned(0, { kind: 'read' }, ['series'])
  expect(await isHiccup()).toBe(true)
  await scanned(0, { kind: 'read' }, ['series'])
  expect(await isHiccup()).toBe(false)
  await scanned(0, { kind: 'read' }, ['series'], 'folder-back')
  expect(await isHiccup()).toBe(false)
  await scanned()
  expect(await isHiccup()).toBe(false)
  await scanned(0, { kind: 'read' }, ['series'])
  expect(await isHiccup()).toBe(true)
})

it('a videos folder that is back asks for a scan, that of an app does not', async () => {
  let isAway = true
  const look = async () => {
    if (isAway) throw new Error('away')
    return fine
  }
  const videos = reader({ look, sources: async () => ({ ...folders(), videoRoots: ['/clips'] }) })
  const app = reader({
    look,
    sources: async () => ({ ...folders(), series: source('one', '/shows') }),
  })
  for (const { health } of [videos, app]) await health.read()
  isAway = false
  for (const { health } of [videos, app, videos]) await health.read()
  expect(videos.reasons).toEqual(['folder-back'])
  expect(app.reasons).toEqual([])
})

it('a folder inside one of the library asks for a scan once it can be read again', async () => {
  let isAway = true
  const { health, scanned, reasons } = reader({
    look: async (root) => {
      if (root === '/a/inner' && isAway) throw new Error('away')
      return fine
    },
  })
  await scanned(0, unread('/a/inner'))
  const seen = await health.read()
  expect(seen).toMatchObject({ problems: [], titlesBlock: block('unwalked') })
  expect(reasons).toEqual([])
  isAway = false
  await health.read()
  await health.read()
  expect(reasons).toEqual(['folder-back'])
  await scanned(0, unread('/a/inner'))
  await health.read()
  expect(reasons).toHaveLength(1)
})

it.each([
  ['a folder', unread('/a/deep'), []],
  ['a source', { kind: 'read' }, ['series']],
  ['anything', { kind: 'failed' }, []],
] as const)('a scan that did not read %s is asked for again after six hours', async (_what, of, no) => {
  const { health, scanned, clock, reasons } = reader()
  await scanned(0, of, no)
  clock.now += DAY / 4 - 1
  await health.read()
  expect(reasons).toEqual([])
  clock.now += 1
  await health.read()
  expect(reasons).toEqual(['retry'])
  await scanned()
  clock.now += DAY
  await health.read()
  expect(reasons).toHaveLength(1)
})

it('a scan that did not read a videos folder says nothing where no folder of titles is walked', async () => {
  const { health, scanned } = reader({ sources: async () => folders() })
  await scanned(0, unread('/clips', '/clips'))
  expect((await health.read()).titlesBlock).toBeNull()
})

it('a folder that is back is not known until a scan that began later has read it', async () => {
  let look = fine
  const { health, scanned, clock, rescans } = reader({ look: async () => look }, ON_ONE)
  look = { ...fine, isEmpty: true, device: 7 }
  await health.read()
  look = fine
  clock.now += 100
  expect((await health.read()).titlesBlock).toEqual(block('unscanned'))
  expect(rescans).toEqual([1100])
  await health.read()
  expect(rescans).toHaveLength(1)
  clock.now += 10
  await scanned(50)
  expect(rescans).toHaveLength(2)
  await scanned(0, unread('/clips', '/clips'))
  expect(rescans).toHaveLength(2)
  expect((await health.read()).titlesBlock).toEqual(block('unwalked', '/clips'))
  await scanned()
  expect((await health.read()).titlesBlock).toBeNull()
  expect(rescans).toHaveLength(2)
})

it('an empty folder nobody saw anything in is no problem, and one not listed any more is forgotten', async () => {
  const { health, filled } = reader(
    { look: async () => ({ ...fine, isEmpty: true }) },
    { '/old': { disk: { device: 1, totalBytes: 100 } } },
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
  expect(first).toMatchObject({
    problems: hangs,
    unknown: ['/c'],
    titlesBlock: block('unreadable', '/b'),
  })
  expect(second).toMatchObject({ problems: hangs, unknown: ['/a', '/c'] })
  expect(looked).toEqual(['/a', '/b'])
  answer()
  await Promise.resolve()
  expect(await health.read()).toMatchObject({ problems: [], unknown: [] })
})

it('a videos folder, and that of an app, are a problem but keep no title from being known', async () => {
  const { health } = reader({
    sources: async () => ({
      ...folders('/a', '/both'),
      series: source('one', '/shows'),
      videoRoots: ['/clips', '/both'],
    }),
    look: async (root) => (root === '/a' ? fine : Promise.reject(new Error('gone'))),
  })
  const { problems, titlesBlock } = await health.read()
  expect(problems).toEqual(
    ['/both', '/clips', '/shows'].map((root) => ({ kind: 'folder', root, why: 'unreadable' })),
  )
  expect(titlesBlock).toBeNull()
})

it('the folders of titles are looked at first, and also while a videos folder hangs', async () => {
  const looked: string[] = []
  const { health } = reader({
    sources: async () => ({ ...folders('/titles', '/more'), videoRoots: ['/clips', '/all'] }),
    look: (root) => {
      looked.push(root)
      return root === '/all' ? new Promise(() => undefined) : Promise.resolve(fine)
    },
    limit: async (work) => {
      if (looked.at(-1) === '/all') throw new Error('no answer in time')
      return work
    },
  })
  await health.read()
  expect(looked).toEqual(['/more', '/titles', '/all'])
  expect(await health.read()).toMatchObject({ unknown: ['/clips'], titlesBlock: null })
  expect(looked.slice(3)).toEqual(['/more', '/titles'])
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
