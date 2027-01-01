/** Where a title may go, and what is read again just before something is written or removed. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { link, unlink } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LibraryDb } from '../db.js'
import { MOVES } from '../files/declarations.js'
import type { RelocationDisk } from '../files/disk.js'
import { libraryFoldersOf } from '../files/targets.js'
import { FILES } from '../rows.js'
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
const originalsThere = (): void => {
  for (const file of SHOW_FILES) expect(readFileSync(rig.path(file), 'utf8')).toBe(file)
}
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
const series = async (): Promise<string> => (await rig.item('series')).id
const targetsOf = async () =>
  rig.service().provider.listMoveTargets({ itemId: await series(), caller: ADMIN })
const ask = async (root: string, folderName: string) => {
  const request = { itemId: await series(), folderId: idOf(root), folderName, caller: ADMIN }
  const files = service().provider
  return {
    preview: await files.previewMove(request),
    started: await files.startMove(request),
    usePreview: await files.previewUseFolder(request),
    used: await files.useFolder(request),
  }
}
const refusedEverywhere = async (root: string, folderName: string, refusal: string) => {
  const answers = await ask(root, folderName)
  for (const answer of Object.values(answers)) expect(answer).toMatchObject({ refusal })
  originalsThere()
  await expect(pathsOf(rig)).resolves.toEqual(oldPaths())
}

describe('where a title may go', () => {
  it('is a folder the scan walks, not where an external manager is mounted', async () => {
    rig.settings.roots = [rig.root]
    rig.settings.managerPath = rig.outside
    mkdirSync(join(rig.outside, 'Anything'))

    const targets = await targetsOf()

    expect(targets.folders.map((folder) => folder.path)).toEqual([rig.root])
    await refusedEverywhere(rig.outside, NEW_FOLDER, 'unknown-folder')
  })

  it('is not a folder root that lies inside a video folder', async () => {
    rig.settings.videoRoots = [rig.second]
    mkdirSync(join(rig.second, 'Inner'))
    rig.settings.roots = [rig.root, join(rig.second, 'Inner')]

    const targets = await targetsOf()

    expect(targets.folders.map((folder) => folder.path)).toEqual([rig.root])
  })

  it.each([
    ['is a video folder', ['Home'], 'Home'],
    ['holds one', ['Home', 'Inner'], 'Home'],
  ])('is never a folder that %s', async (_name, video, folderName) => {
    rig.settings.videoRoots = [join(rig.second, ...video)]
    mkdirSync(join(rig.second, ...video), { recursive: true })

    const targets = await targetsOf()

    expect(targets.folders.find((folder) => folder.path === rig.second)?.existing).toEqual([])
    await refusedEverywhere(rig.second, folderName, 'outside-library')
  })

  it('is asked again when a stopped move goes on', async () => {
    const before = await everything(rig)
    await dieAtFirstLink()
    rig.settings.roots = [rig.root]
    rig.settings.videoRoots = [rig.second]

    await restart(service())

    originalsThere()
    await expect(service().provider.getMoveStatus({ caller: ADMIN })).resolves.toMatchObject({
      state: 'running',
      reason: 'outside-library',
      canStop: true,
    })
    await expect(everything(rig)).resolves.toEqual(before)
    await expect(pathsOf(rig)).resolves.toEqual(oldPaths())
  })
})

describe('a destination that changes while it is copied to', () => {
  it('gets no further file', async () => {
    let written = 0
    const disk = twoDisks({
      deviceOf: async (path) => (path.includes(`${sep}second`) ? (written > 0 ? 3 : 2) : 1),
      write: async (handle, chunk) => {
        written += 1
        await handle.writeFile(chunk)
      },
    })

    const status = await move(service(disk), await requestFor(rig))

    expect(written).toBe(1)
    expect(status).toMatchObject({ state: 'failed', reason: 'library-absent' })
    originalsThere()
  })
})

describe('an original that changes while its copy is read again', () => {
  it('stays the file in use', async () => {
    await dieAtFirstLink()
    const disk = twoDisks({
      deviceOf: async (path) => (path.includes(`${sep}second`) ? 7 : 1),
    })
    const changing: RelocationDisk = {
      ...disk,
      sameContent: async (copy, original) => {
        if (original === rig.path(EPISODE_2)) writeFileSync(original, 'changed by someone')
        return copy !== ''
      },
    }

    await restart(service(changing))

    expect(readFileSync(rig.path(EPISODE_2), 'utf8')).toBe('changed by someone')
    expect(existsSync(moved(EPISODE_2))).toBe(false)
    await expect(pathsOf(rig)).resolves.toContain(rig.path(EPISODE_2))
  })
})

describe('a destination renumbered while a file plays', () => {
  it('has its copy read again before the original goes', async () => {
    const episode = (await rig.item('episode', 2)).id
    let release: (() => void) | null = null
    let renumbered = false
    const read: string[] = []
    const inner = twoDisks({
      deviceOf: async (path) => (path.includes(`${sep}second`) ? (renumbered ? 7 : 2) : 1),
      unlink: async (path) => {
        await unlink(path)
        if (path.includes('.Show S01E02.mkv.mv_')) release ??= rig.activity.hold(episode)
      },
      link,
    })
    const disk: RelocationDisk = {
      ...inner,
      sameContent: async (copy, original) => {
        read.push(original)
        return inner.sameContent(copy, original)
      },
    }
    rig.onWait = async () => {
      renumbered = true
      release?.()
    }

    await move(service(disk), await requestFor(rig))

    expect(read).toContain(rig.path(EPISODE_2))
  })
})

describe('ending a step after its records could not be read', () => {
  it('can be asked again', async () => {
    await dieAtFirstLink()
    let failing = true
    const real = rig.real.db
    const db: LibraryDb = {
      versions: real.versions,
      declare: (declaration) => real.declare(declaration),
      query: async (collection, filter, columns) => {
        if (failing && collection === MOVES) throw new Error('database is busy')
        return real.query(collection, filter, columns)
      },
      count: (collection, filter) => real.count(collection, filter),
      upsertMany: (collection, conflict, rows) => real.upsertMany(collection, conflict, rows),
      deleteWhere: (collection, filter) => real.deleteWhere(collection, filter),
      transact: (writes) => real.transact(writes),
    }
    const files = rig.service(undefined, twoDisks(), db).provider
    const [row] = await real.query(MOVES, {})
    const operationId = String(row?.['id'])

    await expect(files.stopMove({ operationId, caller: ADMIN })).rejects.toThrow('busy')
    failing = false

    await expect(files.stopMove({ operationId, caller: ADMIN })).resolves.toEqual({
      stopping: true,
    })
  })
})

describe('another folder used for a title whose files were never read', () => {
  it('leaves the old file out all the same', async () => {
    for (const file of [EPISODE_1, EPISODE_2]) {
      rig.writeAt(join(rig.second, file.replace('Show (2020)', 'B')), file)
    }
    await rig.real.db.deleteWhere(FILES, { where: { path: rig.path(EPISODE_1) } })

    await rig.service().provider.useFolder({
      itemId: await series(),
      folderId: idOf(rig.second),
      folderName: 'B',
      caller: ADMIN,
    })
    await rig.scan()

    await expect(pathsOf(rig)).resolves.not.toContain(rig.path(EPISODE_1))
  })
})
