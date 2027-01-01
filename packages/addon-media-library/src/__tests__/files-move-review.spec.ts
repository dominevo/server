/** What a second reading of moving and adopting found: each case here was possible once. */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { link, readdir, unlink } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LibraryDb } from '../db.js'
import type { RelocationDisk } from '../files/disk.js'
import { MOVE_FILES, MOVES } from '../files/declarations.js'
import { MOVED_FILES } from '../files/origins.js'
import { libraryFoldersOf } from '../files/targets.js'
import { ITEMS, PROGRESS, WATCHLIST } from '../rows.js'
import { everything, leaveMarks, pathsOf } from './files-marks.js'
import {
  ADMIN,
  EPISODE_1,
  EPISODE_2,
  FILM,
  PICTURE_1,
  SHOW_POSTER,
  SUBTITLE_1,
  type FilesRig,
  filesRig,
} from './files-rig.js'
import { deferred, move, NEW_FOLDER, requestFor, restart, twoDisks } from './files-move-rig.js'

const SHOW_FILES = [EPISODE_1, EPISODE_2, SUBTITLE_1, PICTURE_1, SHOW_POSTER]
const failure = (code: string): Error => Object.assign(new Error(code), { code })
const idOf = (root: string): string => libraryFoldersOf([root])[0]?.id ?? ''

let rig: FilesRig
beforeEach(async () => {
  rig = await filesRig()
  rig.settings.roots = [rig.root, rig.second]
  await leaveMarks(rig)
})
afterEach(() => rig.close())

const moved = (file: string): string => join(rig.second, file.replace('Show (2020)', NEW_FOLDER))
const service = (disk: RelocationDisk = twoDisks()) => rig.service(undefined, disk)
const filesUnder = (folder: string): string[] =>
  existsSync(folder)
    ? readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((entry) => !entry.isDirectory())
        .map((entry) => entry.name)
    : []
const originalsThere = (): void => {
  for (const file of SHOW_FILES) expect(readFileSync(rig.path(file), 'utf8')).toBe(file)
}
const oldPaths = (): string[] => [rig.path(FILM), rig.path(EPISODE_1), rig.path(EPISODE_2)]
const newPaths = (): string[] => [rig.path(FILM), moved(EPISODE_1), moved(EPISODE_2)]

/** No path is both where the library looks and one it leaves out. */
async function noPathIsBothUsedAndReplaced(): Promise<void> {
  const used = new Set(await pathsOf(rig))
  const records = await rig.real.db.query(MOVED_FILES, {})
  const replaced = records.flatMap((row) => (Array.isArray(row['replaces']) ? row['replaces'] : []))
  const paths = replaced.map((entry: unknown) =>
    typeof entry === 'object' && entry !== null && 'path' in entry ? entry.path : entry,
  )
  expect(paths.filter((path) => typeof path === 'string' && used.has(path))).toEqual([])
}

const copyShow = (folder: string): void => {
  cpSync(rig.path('Show (2020)'), join(rig.second, folder), {
    recursive: true,
    preserveTimestamps: true,
  })
}

const use = async (folderName: string, root: string, kind: 'series' | 'movie' = 'series') =>
  rig.service().provider.useFolder({
    itemId: (await rig.item(kind)).id,
    folderId: idOf(root),
    folderName,
    caller: ADMIN,
  })

describe('going back to a folder that was used before', () => {
  it.each([
    ['A, B, A', ['B']],
    ['A, B, C, A', ['B', 'C']],
  ])('keeps the title through %s, each followed by a scan', async (_name, steps) => {
    const before = await everything(rig)
    for (const step of [...steps, 'Show (2020)']) {
      if (step !== 'Show (2020)') copyShow(step)
      const root = step === 'Show (2020)' ? rig.root : rig.second
      await expect(use(step, root)).resolves.toMatchObject({ changed: 2, refusal: null })
      await rig.scan()
      await expect(everything(rig)).resolves.toEqual(before)
      await noPathIsBothUsedAndReplaced()
    }

    await expect(pathsOf(rig)).resolves.toEqual(oldPaths())
  })

  it('does not bring the old files back when the title is moved on afterwards', async () => {
    const before = await everything(rig)
    copyShow('B')
    await use('B', rig.second)
    await rig.scan()

    const preview = await service().provider.previewMove(await requestFor(rig))
    expect(preview).toMatchObject({ refusal: null, refused: [] })
    const status = await move(service(), await requestFor(rig))
    await rig.scan()

    expect(status).toMatchObject({ state: 'done' })
    await expect(everything(rig)).resolves.toEqual(before)
    await expect(pathsOf(rig)).resolves.toEqual(newPaths())
    expect(rig.has(EPISODE_1)).toBe(true)
    await noPathIsBothUsedAndReplaced()
  })
})

describe('what people left on the entries of the folder that is used', () => {
  const progress = (userId: string, itemId: string, updatedAt: number, positionMs: number) => ({
    userId,
    itemId,
    positionMs,
    durationMs: 60_000,
    updatedAt,
    watched: false,
  })

  it('goes to the title, for every person, the later position winning', async () => {
    const kept = await rig.item('episode', 1)
    const series = await rig.item('series')
    copyShow('Other copy')
    await rig.scan()
    const rows = await rig.real.db.query(ITEMS, {})
    const there = rows.find(
      (row) => row['filePath'] === join(rig.second, 'Other copy/Season 01/Show S01E01.mkv'),
    )
    const theirs = String(there?.['id'])
    const theirSeries = String(there?.['parentId'])
    expect(theirs).not.toBe(kept.id)
    await rig.real.db.upsertMany(
      PROGRESS,
      ['userId', 'itemId'],
      [progress('admin', theirs, 5, 9_000), progress('bob', theirs, 3, 2_000)],
    )
    await rig.real.db.upsertMany(
      WATCHLIST,
      ['userId', 'itemId'],
      [{ userId: 'bob', itemId: theirSeries, addedAt: 2 }],
    )
    const request = { itemId: series.id, folderId: idOf(rig.second), folderName: 'Other copy' }

    const preview = await rig.service().provider.previewUseFolder({ ...request, caller: ADMIN })
    const applied = await rig.service().provider.useFolder({ ...request, caller: ADMIN })
    await rig.scan()

    expect(preview).toMatchObject({ historyLost: 0, refusal: null })
    expect(applied).toMatchObject({ changed: 2, historyLost: 0 })
    const marks = await rig.real.db.query(PROGRESS, { where: { itemId: kept.id } })
    expect(marks.map((row) => [row['userId'], row['positionMs']]).toSorted()).toEqual([
      ['admin', 9_000],
      ['bob', 2_000],
    ])
    const listed = await rig.real.db.query(WATCHLIST, { where: { itemId: series.id } })
    expect(listed.map((row) => [row['userId'], row['addedAt']]).toSorted()).toEqual([
      ['admin', 1],
      ['bob', 2],
    ])
  })

  it('is counted when there is no title it can go to', async () => {
    mkdirSync(join(rig.second, 'Other/Season 01'), { recursive: true })
    cpSync(rig.path(FILM), join(rig.second, 'Other/Season 01/Other S01E01.mkv'), {
      preserveTimestamps: true,
    })
    await rig.scan()
    const rows = await rig.real.db.query(ITEMS, {})
    const there = rows.find(
      (row) => row['filePath'] === join(rig.second, 'Other/Season 01/Other S01E01.mkv'),
    )
    await rig.real.db.upsertMany(
      WATCHLIST,
      ['userId', 'itemId'],
      [{ userId: 'bob', itemId: String(there?.['parentId']), addedAt: 2 }],
    )
    const request = {
      itemId: (await rig.item('movie')).id,
      folderId: idOf(rig.second),
      folderName: 'Other',
      caller: ADMIN,
    }

    await expect(rig.service().provider.previewUseFolder(request)).resolves.toMatchObject({
      historyLost: 1,
    })
    await expect(rig.service().provider.useFolder(request)).resolves.toMatchObject({
      changed: 1,
      historyLost: 1,
    })
  })
})

describe('an original that cannot be removed, and a new file that cannot be confirmed', () => {
  it('keeps the title on the new file, the old one out of the catalogue, and says so', async () => {
    const before = await everything(rig)
    const disk = twoDisks({
      unlink: async (path) => {
        if (path.includes(`${sep}library${sep}`)) throw failure('EACCES')
        await unlink(path)
      },
    })

    const status = await move(service(disk), await requestFor(rig))
    await rig.scan()

    expect(status).toMatchObject({ state: 'done', reason: 'some-kept', filesKept: 5 })
    expect(status?.keptFiles).toContainEqual({
      name: 'Show S01E01.mkv',
      reason: 'original-not-removed',
    })
    originalsThere()
    await expect(everything(rig)).resolves.toEqual(before)
    await expect(pathsOf(rig)).resolves.toEqual(newPaths())
    const history = await rig.service().provider.listFileHistory({ caller: ADMIN })
    expect(history[0]).toMatchObject({ operation: 'move', files: 0, kept: 5 })
    await expect(
      rig.logger.lines.some(
        (line) => line.level === 'warn' && line.meta?.['reason'] === 'original-not-removed',
      ),
    ).toBe(true)
  })

  it('does not repoint to a new file of the wrong size', async () => {
    const before = await everything(rig)
    const disk = twoDisks({
      link: async (from, to) => {
        if (!from.endsWith('.part')) throw failure('EXDEV')
        await link(from, to)
        writeFileSync(to, 'short')
      },
    })

    const status = await move(service(disk), await requestFor(rig))
    await rig.scan()

    expect(status?.keptFiles.map((file) => file.reason)).toContain('check-failed')
    originalsThere()
    await expect(everything(rig)).resolves.toEqual(before)
    await expect(pathsOf(rig)).resolves.toEqual(oldPaths())
  })
})

describe('a last step that is not advancing', () => {
  /** Two disks; `itemId` starts playing as the first file takes its new name. */
  const playingFromTheLastStep = (itemId: string) => {
    let release: (() => void) | null = null
    const disk = twoDisks({
      link: async (from, to) => {
        if (!from.endsWith('.part')) throw failure('EXDEV')
        release ??= rig.activity.hold(itemId)
        await link(from, to)
      },
    })
    return { disk, release: () => release?.() }
  }

  it('lets a scan during the wait for a play see each file once', async () => {
    const { disk, release } = playingFromTheLastStep((await rig.item('episode', 1)).id)
    const seen: (readonly string[])[] = []
    rig.onWait = async () => {
      await rig.scan()
      seen.push(await pathsOf(rig))
      release()
    }

    await move(service(disk), await requestFor(rig))

    expect(seen).toEqual([oldPaths()])
  })

  it('refuses the bin to another entry of a film that is moving, by the ids of its videos', async () => {
    const film = await rig.item('movie')
    rig.write('Film copy/Film copy.mkv')
    await rig.addRow(film, rig.path('Film copy/Film copy.mkv'))
    const { disk, release } = playingFromTheLastStep(film.id)
    const refused: unknown[] = []
    rig.onWait = async () => {
      const result = await rig
        .service()
        .provider.binFiles({ itemId: `copy-${film.id}`, stopFetching: false, caller: ADMIN })
      refused.push(...result.results.map((row) => row.refusal))
      release()
    }

    await move(service(disk), await requestFor(rig, 'movie', 'A film'))

    expect(refused).toContain('moving')
    expect(refused).not.toContain(null)
  })

  it('can be ended while it waits: nothing is deleted and nothing appears twice', async () => {
    const before = await everything(rig)
    const { disk, release } = playingFromTheLastStep((await rig.item('episode', 2)).id)
    const files = service(disk)
    const seen: unknown[] = []
    rig.onWait = async () => {
      const status = await files.provider.getMoveStatus({ caller: ADMIN })
      seen.push(status?.canStop)
      await files.provider.stopMove({ operationId: status?.operationId ?? '', caller: ADMIN })
    }

    const status = await move(files, await requestFor(rig))
    release()
    await rig.scan()

    expect(seen).toEqual([true])
    expect(status).toMatchObject({ state: 'failed', reason: 'ended', canStop: false })
    expect(readFileSync(rig.path(EPISODE_2), 'utf8')).toBe(EPISODE_2)
    expect(filesUnder(rig.second).length).toBeGreaterThan(0)
    await expect(everything(rig)).resolves.toEqual(before)
    const paths = await pathsOf(rig)
    expect(paths).toHaveLength(3)
    expect(paths).toContain(rig.path(EPISODE_2))
    await noPathIsBothUsedAndReplaced()
  })

  const dieAtFirstLink = async (): Promise<void> => {
    const died = deferred()
    const disk = twoDisks({
      link: async (from) => {
        if (!from.endsWith('.part')) throw failure('EXDEV')
        died.resolve()
        await new Promise<never>(() => {})
      },
    })
    await service(disk).provider.startMove(await requestFor(rig))
    await died.promise
  }

  it('can be ended after a restart while its disk is away', async () => {
    await dieAtFirstLink()
    renameSync(rig.second, `${rig.second}.away`)
    mkdirSync(rig.second)
    await restart(service())
    const files = service().provider
    const status = await files.getMoveStatus({ caller: ADMIN })

    expect({ ...status, keptFiles: [] }).toMatchObject({
      state: 'running',
      canStop: true,
      reason: 'library-absent',
    })
    originalsThere()
    const preview = await files.previewMove(await requestFor(rig))
    expect(preview.refusal).not.toBeNull()
    const binned = await files.binFiles({
      itemId: (await rig.item('series')).id,
      stopFetching: false,
      caller: ADMIN,
    })
    expect(binned.results.map((row) => row.refusal)).toContain('moving')

    await expect(
      files.stopMove({ operationId: status?.operationId ?? '', caller: ADMIN }),
    ).resolves.toEqual({ stopping: true })

    await expect(files.getMoveStatus({ caller: ADMIN })).resolves.toMatchObject({
      state: 'failed',
      reason: 'ended',
    })
    originalsThere()
    await expect(pathsOf(rig)).resolves.toEqual(oldPaths())
  })

  it('does not delay the start of a restarted process', async () => {
    await dieAtFirstLink()
    rig.activity.hold((await rig.item('episode', 1)).id)
    rig.onWait = () => new Promise<never>(() => {})
    const files = service()

    await files.recover()

    await expect(files.provider.getMoveStatus({ caller: ADMIN })).resolves.toMatchObject({
      state: 'running',
    })
  })
})

describe('a destination whose disk is not there', () => {
  const removeParts = (but = ''): void => {
    for (const entry of readdirSync(rig.second, { recursive: true, withFileTypes: true })) {
      if (!entry.name.endsWith('.part') || (but !== '' && entry.name.includes(but))) continue
      rmSync(join(entry.parentPath, entry.name))
    }
  }

  it('is refused when it is empty and the catalogue has files in it', async () => {
    await move(service(), await requestFor(rig, 'movie', 'A film'))
    renameSync(rig.second, `${rig.second}.away`)
    mkdirSync(rig.second)
    const files = service().provider
    const request = await requestFor(rig)

    await expect(files.previewMove(request)).resolves.toMatchObject({ refusal: 'library-absent' })
    await expect(files.startMove(request)).resolves.toMatchObject({ refusal: 'library-absent' })
    await expect(files.previewUseFolder(request)).resolves.toMatchObject({
      refusal: 'library-absent',
    })
    expect(filesUnder(rig.second)).toEqual([])
  })

  const changingDisk = (after: () => boolean): RelocationDisk =>
    twoDisks({
      deviceOf: async (path) => (path.includes(`${sep}second`) ? (after() ? 3 : 2) : 1),
    })

  it('stops the copy when the disk is another one before the last step', async () => {
    let copied = 0
    const disk = twoDisks({
      deviceOf: async (path) => (path.includes(`${sep}second`) ? (copied > 1 ? 3 : 2) : 1),
      write: async (handle, chunk) => {
        copied += 1
        await handle.writeFile(chunk)
        // Another disk: what was copied to the first one is not on it.
        if (copied === 2) removeParts(`.${chunk.toString().split('/').at(-1)}.mv_`)
      },
    })

    const status = await move(service(disk), await requestFor(rig))

    expect(status).toMatchObject({ state: 'failed', reason: 'library-absent' })
    originalsThere()
  })

  it('does not go on with the last step on another disk after a restart', async () => {
    const died = deferred()
    const disk = twoDisks({
      link: async (from) => {
        if (!from.endsWith('.part')) throw failure('EXDEV')
        died.resolve()
        await new Promise<never>(() => {})
      },
    })
    await service(disk).provider.startMove(await requestFor(rig))
    await died.promise

    removeParts()
    await restart(service(changingDisk(() => true)))

    originalsThere()
    await expect(service().provider.getMoveStatus({ caller: ADMIN })).resolves.toMatchObject({
      state: 'running',
      reason: 'library-absent',
    })
  })
})

describe('copies that cannot be removed and folders that cannot be read', () => {
  it('does not stay copying for ever, and removes the copies once it can', async () => {
    const stuck = twoDisks({
      write: async () => {
        throw failure('EIO')
      },
      unlink: async (path) => {
        if (path.endsWith('.part')) throw failure('EROFS')
        await unlink(path)
      },
    })

    const status = await move(service(stuck), await requestFor(rig))

    expect(status).toMatchObject({ state: 'failed', reason: 'copy-failed' })
    expect(filesUnder(rig.second).length).toBeGreaterThan(0)
    await expect(rig.real.db.query(MOVE_FILES, {})).resolves.not.toEqual([])

    await restart(service())

    expect(filesUnder(rig.second)).toEqual([])
    await expect(rig.real.db.query(MOVE_FILES, {})).resolves.toEqual([])
    originalsThere()
  })

  it('refuses a move when a folder of the title cannot be read', async () => {
    const disk = twoDisks({
      list: async (folder) => {
        if (folder.endsWith('Season 01')) throw failure('EACCES')
        return readdir(folder, { withFileTypes: true })
      },
    })

    const preview = await service(disk).provider.previewMove(await requestFor(rig))

    expect(preview).toMatchObject({ refusal: 'files-refused' })
    expect(preview.refused).toContainEqual({ name: 'Season 01', refusal: 'unreadable' })
  })
})

/** The process dies at the n-th write of the records, the repoints among them. */
function dyingDb(nth: number, when: 'before' | 'after') {
  const died = deferred()
  const real = rig.real.db
  let writes = 0
  let dead = false
  const dying = async <T>(run: () => Promise<T>): Promise<T> => {
    writes += 1
    if (!dead && writes !== nth) return run()
    if (!dead && when === 'after') await run()
    dead = true
    died.resolve()
    return new Promise<never>(() => {})
  }
  const db: LibraryDb = {
    versions: real.versions,
    declare: (declaration) => real.declare(declaration),
    query: (collection, filter, columns) => real.query(collection, filter, columns),
    count: (collection, filter) => real.count(collection, filter),
    upsertMany: (collection, conflict, rows) =>
      collection === MOVES || collection === MOVE_FILES
        ? dying(() => real.upsertMany(collection, conflict, rows))
        : real.upsertMany(collection, conflict, rows),
    deleteWhere: (collection, filter) =>
      collection === MOVE_FILES
        ? dying(() => real.deleteWhere(collection, filter))
        : real.deleteWhere(collection, filter),
    transact: (writes_) => dying(() => real.transact(writes_)),
  }
  return { db, died: died.promise, count: () => writes }
}

describe.each(['before', 'after'] as const)('a process that dies %s a record write', (when) => {
  it.each(
    Array.from({ length: 36 }, (_, index) => index + 1),
  )('leaves every file catalogued once after a restart (write %i)', async (nth) => {
    const before = await everything(rig)
    const dying = dyingDb(nth, when)
    const request = await requestFor(rig)
    const first = rig.service(undefined, twoDisks(), dying.db)
    const run = first.provider.startMove(request).then(() => first.moved())
    await Promise.race([dying.died, run])

    await restart(service())
    await rig.scan()

    await expect(everything(rig)).resolves.toEqual(before)
    const paths = await pathsOf(rig)
    for (const path of paths) expect(existsSync(path)).toBe(true)
    expect([oldPaths(), newPaths().toSorted()]).toContainEqual(paths)
    for (const file of SHOW_FILES) {
      const at = existsSync(moved(file)) ? moved(file) : rig.path(file)
      expect(readFileSync(at, 'utf8')).toBe(file)
    }
    await noPathIsBothUsedAndReplaced()
  })
})
