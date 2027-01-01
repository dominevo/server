import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { link, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DiskIo, RelocationDisk } from '../files/disk.js'
import { FREE_MARGIN_BYTES } from '../files/move-plan.js'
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
import { deferred, move, restart, NEW_FOLDER, requestFor, twoDisks } from './files-move-rig.js'

const SHOW_FILES = [EPISODE_1, EPISODE_2, SUBTITLE_1, PICTURE_1, SHOW_POSTER]
const movedName = (file: string): string => file.replace('Show (2020)', NEW_FOLDER)
const failure = (code: string): Error => Object.assign(new Error(code), { code })

describe('moving a title to another disk', () => {
  let rig: FilesRig
  beforeEach(async () => {
    rig = await filesRig()
    rig.settings.roots = [rig.root, rig.second]
    await leaveMarks(rig)
  })
  afterEach(() => rig.close())

  const at = (file: string): string => join(rig.second, movedName(file))
  const service = (disk: RelocationDisk = twoDisks()) => rig.service(undefined, disk)
  const everyFile = (folder: string): string[] =>
    existsSync(folder)
      ? readdirSync(folder, { recursive: true, withFileTypes: true })
          .filter((entry) => !entry.isDirectory())
          .map((entry) => entry.name)
      : []
  const untouched = (): void => {
    for (const file of SHOW_FILES) expect(readFileSync(rig.path(file), 'utf8')).toBe(file)
    expect(everyFile(rig.second)).toEqual([])
  }
  const allMoved = (): void => {
    for (const file of SHOW_FILES) {
      expect(readFileSync(at(file), 'utf8')).toBe(file)
      expect(rig.has(file)).toBe(false)
    }
    expect(everyFile(rig.second)).toHaveLength(SHOW_FILES.length)
  }

  it('copies, checks, then removes the originals, keeping ids, marks and the match', async () => {
    const before = await everything(rig)
    const preview = await service().provider.previewMove(await requestFor(rig))

    const status = await move(service(), await requestFor(rig))

    expect(preview).toMatchObject({ sameDisk: false, refusal: null })
    expect(preview.copyBytes).toBe(preview.totalBytes)
    expect(status).toMatchObject({ state: 'done', filesKept: 0 })
    expect(status?.bytesDone).toBe(preview.copyBytes)
    allMoved()
    await rig.scan()
    await expect(everything(rig)).resolves.toEqual(before)
    await expect(pathsOf(rig)).resolves.toEqual([rig.path(FILM), at(EPISODE_1), at(EPISODE_2)])
  })

  it.each([
    ['cannot be measured', null, 'space-unreadable'],
    ['is too small', FREE_MARGIN_BYTES, 'no-space'],
  ])('refuses when the free space %s', async (_name, free, refusal) => {
    const disk = twoDisks({ freeBytes: async () => free })

    const preview = await service(disk).provider.previewMove(await requestFor(rig))
    const started = await service(disk).provider.startMove(await requestFor(rig))

    expect(preview).toMatchObject({ refusal })
    expect(started).toEqual({ operationId: null, refusal })
    untouched()
  })

  it('asks for the free space again before each file', async () => {
    let asked = 0
    const disk = twoDisks({
      freeBytes: async () => {
        asked += 1
        return asked > 3 ? 0 : 100 * 1024 ** 3
      },
    })

    const status = await move(service(disk), await requestFor(rig))

    expect(status).toMatchObject({ state: 'failed', reason: 'no-space' })
    untouched()
  })

  it.each([
    ['a disk that fills up', 'ENOSPC', 'no-space'],
    ['a disk that fails', 'EIO', 'copy-failed'],
  ])('removes its copies on %s and leaves the originals', async (_name, code, reason) => {
    let written = 0
    const disk = twoDisks({
      write: async (handle, chunk) => {
        written += 1
        if (written === 3) throw failure(code)
        await handle.writeFile(chunk)
      },
    })

    const status = await move(service(disk), await requestFor(rig))

    expect(status).toMatchObject({ state: 'failed', reason })
    untouched()
    expect(existsSync(join(rig.second, NEW_FOLDER))).toBe(false)
  })

  it('does not trust a copy that reads back differently', async () => {
    const disk = twoDisks({
      write: async (handle, chunk) => {
        await handle.writeFile(Buffer.from(chunk).reverse())
      },
    })

    const status = await move(service(disk), await requestFor(rig))

    expect(status).toMatchObject({ state: 'failed', reason: 'check-failed' })
    untouched()
  })

  it.each([
    ['being copied', 1],
    ['already copied', 3],
  ])('stops when an original changes while %s', async (_name, nth) => {
    let written = 0
    let first = ''
    const disk = twoDisks({
      write: async (handle, chunk) => {
        written += 1
        if (written === 1) first = SHOW_FILES.find((file) => file === chunk.toString()) ?? ''
        await handle.writeFile(chunk)
        if (written === nth) writeFileSync(rig.path(first), 'changed by someone')
      },
    })

    const status = await move(service(disk), await requestFor(rig))

    expect(status).toMatchObject({ state: 'failed', reason: 'changed' })
    expect(readFileSync(rig.path(first), 'utf8')).toBe('changed by someone')
    // The copy of the changed file stays: its original is no longer what it was made from.
    const name = first.split('/').at(-1) ?? ''
    expect(everyFile(rig.second).filter((left) => !left.startsWith(`.${name}.mv_`))).toEqual([])
    for (const file of SHOW_FILES) expect(rig.has(file)).toBe(true)
  })

  it('stops a copy when asked, removing only its own copies', async () => {
    mkdirSync(join(rig.second, NEW_FOLDER), { recursive: true })
    const foreign = join(rig.second, NEW_FOLDER, '.other.mv_someone.part')
    writeFileSync(foreign, 'of someone else')
    let running: ReturnType<typeof service> | null = null
    let written = 0
    const disk = twoDisks({
      write: async (handle, chunk) => {
        written += 1
        await handle.writeFile(chunk)
        if (written !== 2) return
        const status = await running?.provider.getMoveStatus({ caller: ADMIN })
        expect(status).toMatchObject({ state: 'running', step: 'copy', canStop: true })
        await running?.provider.stopMove({ operationId: status?.operationId ?? '', caller: ADMIN })
      },
    })
    running = service(disk)

    const status = await move(running, await requestFor(rig))

    expect(status).toMatchObject({ state: 'stopped', reason: 'stopped' })
    expect(everyFile(rig.second)).toEqual(['.other.mv_someone.part'])
    for (const file of SHOW_FILES) expect(rig.has(file)).toBe(true)
  })

  it('shows a scan during the copy no new title', async () => {
    const before = await everything(rig)
    let scanned = false
    const disk = twoDisks({
      write: async (handle, chunk) => {
        await handle.writeFile(chunk)
        if (scanned || chunk.toString() !== EPISODE_2) return
        scanned = true
        await rig.scan()
        await expect(everything(rig)).resolves.toEqual(before)
      },
    })

    await move(service(disk), await requestFor(rig))

    expect(scanned).toBe(true)
    allMoved()
  })

  it('keeps an original that changed just before its removal, and drops that copy', async () => {
    const episode = (await rig.item('episode', 2)).id
    let release: (() => void) | null = null
    const disk = twoDisks({
      unlink: async (path) => {
        await unlink(path)
        if (path.includes('.Show S01E02.mkv.mv_')) {
          release ??= rig.activity.hold(episode)
        }
      },
    })
    rig.onWait = async () => {
      writeFileSync(rig.path(EPISODE_2), 'a better copy')
      release?.()
    }

    const status = await move(service(disk), await requestFor(rig))

    expect(status).toMatchObject({ state: 'done', filesKept: 1 })
    expect(readFileSync(rig.path(EPISODE_2), 'utf8')).toBe('a better copy')
    expect(existsSync(at(EPISODE_2))).toBe(false)
    await expect(pathsOf(rig)).resolves.toContain(rig.path(EPISODE_2))
  })

  it('undoes a copy a dead process left, and nothing else', async () => {
    const died = deferred()
    let written = 0
    const disk = twoDisks({
      write: async (handle, chunk) => {
        written += 1
        await handle.writeFile(chunk)
        if (written < 3) return
        died.resolve()
        await new Promise<never>(() => {})
      },
    })
    await service(disk).provider.startMove(await requestFor(rig))
    await died.promise
    const foreign = join(rig.second, NEW_FOLDER, '.other.mv_someone.part')
    writeFileSync(foreign, 'of someone else')

    await restart(service())

    expect(everyFile(rig.second)).toEqual(['.other.mv_someone.part'])
    for (const file of SHOW_FILES) expect(rig.has(file)).toBe(true)
    await expect(service().provider.getMoveStatus({ caller: ADMIN })).resolves.toMatchObject({
      state: 'interrupted',
    })
  })

  describe.each(['before', 'after'] as const)('a process that dies %s a call', (when) => {
    it.each([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    ])('of the last step finishes it after a restart (call %i)', async (nth) => {
      const before = await everything(rig)
      const died = deferred()
      let calls = 0
      const dying = async (run: () => Promise<void>): Promise<void> => {
        calls += 1
        if (calls !== nth) return run()
        if (when === 'after') await run()
        died.resolve()
        await new Promise<never>(() => {})
      }
      const io: Partial<DiskIo> = {
        link: (from, to) => dying(() => link(from, to)),
        unlink: (path) => dying(() => unlink(path)),
      }
      // Across the two folders a link is still refused.
      const disk = twoDisks({
        link: async (from, to) => io.link?.(from, to),
        unlink: io.unlink,
      })
      await service(disk).provider.startMove(await requestFor(rig))
      await died.promise

      await restart(service())

      allMoved()
      await rig.scan()
      await expect(everything(rig)).resolves.toEqual(before)
    })
  })
})
