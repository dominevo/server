/** The ends of a move: a disk away, a renumbered disk, copies left over, and the scans it holds. */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { link, unlink } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRelocationDisk, type DiskIo, type RelocationDisk } from '../files/disk.js'
import { MOVE_FILES } from '../files/declarations.js'
import { MOVED_FILES } from '../files/origins.js'
import { libraryFoldersOf } from '../files/targets.js'
import { ITEMS, PROGRESS } from '../rows.js'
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
const oldPaths = (): string[] => [rig.path(FILM), rig.path(EPISODE_1), rig.path(EPISODE_2)]
const newPaths = (): string[] => [rig.path(FILM), moved(EPISODE_1), moved(EPISODE_2)].toSorted()
const filesUnder = (folder: string): string[] =>
  existsSync(folder)
    ? readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((entry) => !entry.isDirectory())
        .map((entry) => join(entry.parentPath, entry.name))
    : []
const parts = (): string[] => filesUnder(rig.second).filter((path) => path.endsWith('.part'))
const partOf = (file: string): string => {
  const name = file.split('/').at(-1) ?? ''
  const found = parts().find((path) => path.includes(`${sep}.${name}.mv_`))
  if (found === undefined) throw new Error(`no partial copy of ${name}`)
  return found
}
const originalsThere = (): void => {
  for (const file of SHOW_FILES) expect(readFileSync(rig.path(file), 'utf8')).toBe(file)
}
const away = (): void => {
  renameSync(rig.second, `${rig.second}.away`)
  mkdirSync(rig.second)
}
const back = (): void => {
  rmSync(rig.second, { recursive: true })
  renameSync(`${rig.second}.away`, rig.second)
}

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

/** The copies are made, the first file is not given its name yet. */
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

/** The library looks at the first file's new place, and its original is still there. */
const dieBeforeTheOriginalGoes = async (): Promise<void> => {
  const died = deferred()
  const disk = twoDisks({
    unlink: async (path) => {
      if (!path.includes(`${sep}second${sep}`)) {
        died.resolve()
        await new Promise<never>(() => {})
      }
      await unlink(path)
    },
  })
  await service(disk).provider.startMove(await requestFor(rig))
  await died.promise
}

/** A disk that cannot look at the first file's new place. */
const blind = (): RelocationDisk => {
  const disk = twoDisks()
  const first = moved(EPISODE_1)
  return {
    ...disk,
    sizeOf: async (path) => (path === first ? null : disk.sizeOf(path)),
    versionOf: async (path) => (path === first ? null : disk.versionOf(path)),
  }
}

const endStuck = async (disk: RelocationDisk = twoDisks()): Promise<void> => {
  const files = service(disk).provider
  const status = await files.getMoveStatus({ caller: ADMIN })
  await expect(
    files.stopMove({ operationId: status?.operationId ?? '', caller: ADMIN }),
  ).resolves.toEqual({ stopping: true })
}

const renumbered = (io: Partial<DiskIo> = {}): RelocationDisk =>
  twoDisks({ deviceOf: async (path) => (path.includes(`${sep}second`) ? 7 : 1), ...io })

describe('scans asked for while a move holds them', () => {
  const held = () => {
    const scans = rig.scanController()
    const files = rig.service(undefined, twoDisks(), undefined, {
      rescan: () => void scans.start('manual'),
      holdScans: () => scans.hold(),
    })
    return { scans, files }
  }

  it('runs the scan a finished move asks for', async () => {
    const { scans, files } = held()

    await move(files, await requestFor(rig))

    await expect.poll(() => scans.status().lastFinishedAt).not.toBeNull()
  })

  it('runs the scan of the start when a resumed step held first', async () => {
    const scans = rig.scanController()
    const release = await scans.hold()

    expect(scans.start('boot')).toBe(false)
    expect(scans.status().running).toBe(false)
    release()

    expect(scans.status().running).toBe(true)
    await expect.poll(() => scans.status().lastFinishedAt).not.toBeNull()
  })

  it('waits for the last hold', async () => {
    const scans = rig.scanController()
    const first = await scans.hold()
    const second = await scans.hold()
    scans.start('manual')

    first()
    expect(scans.status().running).toBe(false)
    second()

    expect(scans.status().running).toBe(true)
    await expect.poll(() => scans.status().running).toBe(false)
  })
})

describe('a new place that cannot be looked at', () => {
  it('is waited for while the library looks at it, and nothing is hidden', async () => {
    const before = await everything(rig)
    await dieBeforeTheOriginalGoes()

    await restart(service(blind()))
    await rig.scan()

    await expect(everything(rig)).resolves.toEqual(before)
    await expect(pathsOf(rig)).resolves.toContain(moved(EPISODE_1))
    await noPathIsBothUsedAndReplaced()
    await restart(service())
    await rig.scan()
    await expect(everything(rig)).resolves.toEqual(before)
    await expect(pathsOf(rig)).resolves.toEqual(newPaths())
  })

  it('is left for the original when the step is ended with its disk away', async () => {
    const before = await everything(rig)
    await dieBeforeTheOriginalGoes()
    away()
    await restart(service())

    await endStuck()

    originalsThere()
    await expect(pathsOf(rig)).resolves.toEqual(oldPaths())
    await noPathIsBothUsedAndReplaced()
    back()
    await restart(service())
    await rig.scan()
    await expect(everything(rig)).resolves.toEqual(before)
    await expect(pathsOf(rig)).resolves.toEqual(oldPaths())
    expect(parts()).toEqual([])
    await expect(rig.real.db.query(MOVE_FILES, {})).resolves.toEqual([])
  })
})

describe.each([
  ['adopt, then move', ['adopt', 'move']],
  ['a move stopped before the original goes, resumed blind, ended', ['die', 'blind', 'end']],
  ['a move stopped, resumed, then another folder used', ['die', 'resume', 'adopt']],
  ['adopt, a move stopped, ended with the disk away', ['adopt', 'die', 'away', 'end']],
] as const)('through %s', (_name, steps) => {
  it('no path in use is ever left out, and the title stays', async () => {
    const before = await everything(rig)
    const run = {
      adopt: async () => {
        mkdirSync(join(rig.root, 'Copy/Season 01'), { recursive: true })
        for (const file of [EPISODE_1, EPISODE_2]) {
          const at = join(rig.root, file.replace('Show (2020)', 'Copy'))
          writeFileSync(at, file)
          utimesSync(at, statSync(rig.path(FILM)).atime, statSync(rig.path(FILM)).mtime)
        }
        await rig.service().provider.useFolder({
          itemId: (await rig.item('series')).id,
          folderId: idOf(rig.root),
          folderName: 'Copy',
          caller: ADMIN,
        })
        await rig.scan()
      },
      move: async () => void (await move(service(), await requestFor(rig))),
      die: dieBeforeTheOriginalGoes,
      blind: async () => restart(service(blind())),
      resume: async () => restart(service()),
      away: async () => {
        away()
        await restart(service())
      },
      end: async () => endStuck(blind()),
    }

    for (const step of steps) {
      await run[step]()
      await noPathIsBothUsedAndReplaced()
    }
    if (!existsSync(`${rig.second}.away`)) await rig.scan()

    await expect(everything(rig)).resolves.toEqual(before)
  })
})

describe('a move that did not get to its last step', () => {
  it('leaves nothing out of the scan, copies it could not remove or not', async () => {
    const stuck = twoDisks({
      write: async () => {
        throw failure('EIO')
      },
      unlink: async (path) => {
        if (path.endsWith('.part')) throw failure('EROFS')
        await unlink(path)
      },
    })
    await move(service(stuck), await requestFor(rig))

    rig.writeAt(moved(EPISODE_1), 'brought by hand')
    await rig.scan()

    await expect(pathsOf(rig)).resolves.toContain(moved(EPISODE_1))
  })
})

describe('library folders written with a slash at the end', () => {
  it('does not keep the last step waiting', async () => {
    rig.settings.roots = [`${rig.root}/`, `${rig.second}/`]

    const status = await move(service(), await requestFor(rig))

    expect(status).toMatchObject({ state: 'done', filesKept: 0 })
    for (const file of SHOW_FILES) expect(existsSync(moved(file))).toBe(true)
  })
})

describe('a path left out of the scan', () => {
  it('shows a new file put where a hidden one was removed by hand', async () => {
    mkdirSync(join(rig.second, 'B/Season 01'), { recursive: true })
    for (const file of [EPISODE_1, EPISODE_2]) {
      rig.writeAt(join(rig.second, file.replace('Show (2020)', 'B')), file)
    }
    await rig.service().provider.useFolder({
      itemId: (await rig.item('series')).id,
      folderId: idOf(rig.second),
      folderName: 'B',
      caller: ADMIN,
    })
    await rig.scan()
    await expect(pathsOf(rig)).resolves.not.toContain(rig.path(EPISODE_1))

    rmSync(rig.path(EPISODE_1))
    rig.write(EPISODE_1, 'another recording of it')
    await rig.scan()

    await expect(pathsOf(rig)).resolves.toContain(rig.path(EPISODE_1))
  })

  it('is never one where nothing was written', async () => {
    await dieAtFirstLink()
    await endStuck()

    rig.writeAt(moved(EPISODE_1), 'brought by hand')
    await rig.scan()

    await expect(pathsOf(rig)).resolves.toContain(moved(EPISODE_1))
  })
})

describe('a destination that answers with another number', () => {
  it('goes on when every file the records name is there', async () => {
    const before = await everything(rig)
    await dieAtFirstLink()

    await restart(service(renumbered()))
    await rig.scan()

    await expect(everything(rig)).resolves.toEqual(before)
    await expect(pathsOf(rig)).resolves.toEqual(newPaths())
  })

  it('keeps an original whose copy no longer reads the same', async () => {
    await dieAtFirstLink()
    const part = partOf(EPISODE_2)
    writeFileSync(part, readFileSync(part).reverse())

    await restart(service(renumbered()))

    expect(readFileSync(rig.path(EPISODE_2), 'utf8')).toBe(EPISODE_2)
    await expect(service().provider.getMoveStatus({ caller: ADMIN })).resolves.toMatchObject({
      state: 'done',
      keptFiles: [{ name: 'Show S01E02.mkv', reason: 'check-failed' }],
    })
    await expect(pathsOf(rig)).resolves.toContain(rig.path(EPISODE_2))
  })

  it('is refused when one of them is not there', async () => {
    await dieAtFirstLink()
    rmSync(partOf(EPISODE_2))

    await restart(service(renumbered()))

    originalsThere()
    await expect(service().provider.getMoveStatus({ caller: ADMIN })).resolves.toMatchObject({
      state: 'running',
      reason: 'library-absent',
    })
  })

  it('goes on with a move on one disk that had copied nothing', async () => {
    const died = deferred()
    const oneDisk = createRelocationDisk({
      deviceOf: async () => 1,
      link: async () => {
        died.resolve()
        await new Promise<never>(() => {})
      },
    })
    await service(oneDisk).provider.startMove(await requestFor(rig))
    await died.promise

    await restart(service(createRelocationDisk({ deviceOf: async () => 9, link })))

    await expect(service().provider.getMoveStatus({ caller: ADMIN })).resolves.toMatchObject({
      state: 'done',
    })
    await expect(pathsOf(rig)).resolves.toEqual(newPaths())
  })
})

describe('partial copies after a stuck step is ended', () => {
  it('goes, with its record, once the original is seen unchanged', async () => {
    await dieAtFirstLink()

    await endStuck()

    expect(parts()).toEqual([])
    await expect(rig.real.db.query(MOVE_FILES, {})).resolves.toEqual([])
    originalsThere()
  })

  it('stays, with its record, while its original is not what was copied', async () => {
    await dieAtFirstLink()
    writeFileSync(rig.path(EPISODE_2), 'changed by someone')
    const part = partOf(EPISODE_2)

    await endStuck()
    await restart(service())

    expect(parts()).toEqual([part])
    await expect(rig.real.db.query(MOVE_FILES, {})).resolves.toHaveLength(1)
  })
})

describe('a library folder that has never held anything', () => {
  const preview = async () => service().provider.previewMove(await requestFor(rig))

  it('is said to be empty, hidden files or not', async () => {
    rig.writeAt(join(rig.second, '.hidden'), 'x')

    await expect(preview()).resolves.toMatchObject({ emptyLibrary: true, refusal: null })
  })

  it('is not when it holds something', async () => {
    rig.writeAt(join(rig.second, 'Other/readme.txt'), 'x')

    await expect(preview()).resolves.toMatchObject({ emptyLibrary: false })
  })

  it('is away, not empty, when it holds only hidden files and the catalogue has some', async () => {
    await move(service(), await requestFor(rig, 'movie', 'A film'))
    away()
    rig.writeAt(join(rig.second, '.hidden'), 'x')

    await expect(preview()).resolves.toMatchObject({
      refusal: 'library-absent',
      emptyLibrary: false,
    })
  })
})

describe('marks that meet on one entry', () => {
  it('stays watched, at the position of the later one', async () => {
    const kept = await rig.item('episode', 1)
    for (const file of [EPISODE_1, EPISODE_2]) {
      rig.writeAt(join(rig.second, file.replace('Show (2020)', 'B')), file)
    }
    await rig.scan()
    const rows = await rig.real.db.query(ITEMS, {})
    const there = rows.find(
      (row) => row['filePath'] === join(rig.second, 'B/Season 01/Show S01E01.mkv'),
    )
    await rig.real.db.upsertMany(
      PROGRESS,
      ['userId', 'itemId'],
      [
        {
          userId: 'admin',
          itemId: String(there?.['id']),
          positionMs: 9_000,
          durationMs: 60_000,
          updatedAt: 0,
          watched: true,
        },
      ],
    )

    await rig.service().provider.useFolder({
      itemId: (await rig.item('series')).id,
      folderId: idOf(rig.second),
      folderName: 'B',
      caller: ADMIN,
    })

    const [mark] = await rig.real.db.query(PROGRESS, { where: { itemId: kept.id } })
    expect([mark?.['positionMs'], Boolean(mark?.['watched'])]).toEqual([1_000, true])
  })
})
