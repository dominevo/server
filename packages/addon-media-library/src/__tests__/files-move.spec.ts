import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { link, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRelocationDisk, type DiskIo } from '../files/disk.js'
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
import { move, NEW_FOLDER, requestFor } from './files-move-rig.js'

const SHOW_FILES = [EPISODE_1, EPISODE_2, SUBTITLE_1, PICTURE_1, SHOW_POSTER]
const movedName = (file: string): string => file.replace('Show (2020)', NEW_FOLDER)

describe('moving a title to another folder of the same disk', () => {
  let rig: FilesRig
  beforeEach(async () => {
    rig = await filesRig()
    rig.settings.roots = [rig.root, rig.second]
    await leaveMarks(rig)
  })
  afterEach(() => rig.close())

  const at = (file: string): string => join(rig.second, movedName(file))
  const allMoved = (): void => {
    for (const file of SHOW_FILES) {
      expect(readFileSync(at(file), 'utf8')).toBe(file)
      expect(rig.has(file)).toBe(false)
    }
  }

  it('says what would move without writing', async () => {
    const preview = await rig.service().provider.previewMove(await requestFor(rig))

    expect(preview).toMatchObject({
      to: join(rig.second, NEW_FOLDER),
      videos: 2,
      otherFiles: 3,
      copyBytes: 0,
      sameDisk: true,
      refused: [],
      refusal: null,
    })
    expect(existsSync(join(rig.second, NEW_FOLDER))).toBe(false)
  })

  it('moves every file and keeps ids, marks and the match, also through a scan', async () => {
    const before = await everything(rig)

    const status = await move(rig.service(), await requestFor(rig))

    expect(status).toMatchObject({ state: 'done', filesDone: 5, filesKept: 0 })
    allMoved()
    expect(existsSync(rig.path('Show (2020)'))).toBe(false)
    expect(existsSync(rig.root)).toBe(true)
    await expect(everything(rig)).resolves.toEqual(before)
    await rig.scan()
    await expect(everything(rig)).resolves.toEqual(before)
    await expect(pathsOf(rig)).resolves.toEqual([rig.path(FILM), at(EPISODE_1), at(EPISODE_2)])
    const history = await rig.service().provider.listFileHistory({ caller: ADMIN })
    expect(history[0]).toMatchObject({ operation: 'move', files: 5 })
    expect(rig.rescans.count).toBe(1)
    expect(rig.holds).toEqual({ taken: 1, released: 1 })
  })

  it('refuses a name already taken, in the preview and at the start', async () => {
    const taken = join(rig.second, NEW_FOLDER, 'Season 01')
    rig.writeAt(join(taken, 'Show S01E02.mkv'), 'another file')

    const preview = await rig.service().provider.previewMove(await requestFor(rig))
    const started = await rig.service().provider.startMove(await requestFor(rig))

    expect(preview).toMatchObject({ refusal: 'files-refused', present: ['Show S01E02.mkv'] })
    expect(started).toEqual({ operationId: null, refusal: 'files-refused' })
    expect(rig.has(EPISODE_1)).toBe(true)
  })

  it('never writes over a file that takes the name just before the write', async () => {
    let taken = false
    const disk = createRelocationDisk({
      link: async (from, to) => {
        if (!taken && to.endsWith('S01E02.mkv')) {
          taken = true
          writeFileSync(to, 'arrived late')
        }
        await link(from, to)
      },
    })

    const status = await move(rig.service(undefined, disk), await requestFor(rig))

    expect(status).toMatchObject({ state: 'done', filesKept: 1, reason: 'some-kept' })
    expect(readFileSync(at(EPISODE_2), 'utf8')).toBe('arrived late')
    expect(readFileSync(rig.path(EPISODE_2), 'utf8')).toBe(EPISODE_2)
    await expect(pathsOf(rig)).resolves.toContain(rig.path(EPISODE_2))
  })

  it('refuses a video that is a link out of the library', async () => {
    const outside = join(rig.outside, 'elsewhere.mkv')
    renameSync(rig.path(EPISODE_2), outside)
    symlinkSync(outside, rig.path(EPISODE_2))

    const started = await rig.service().provider.startMove(await requestFor(rig))

    expect(started.operationId).toBeNull()
    expect(readFileSync(outside, 'utf8')).toBe(EPISODE_2)
    expect(rig.has(EPISODE_1)).toBe(true)
  })

  it('refuses a file that has a second name inside the title', async () => {
    symlinkSync(rig.path(EPISODE_1), rig.path('Show (2020)/Season 01/alias S01E03.mkv'))
    await rig.scan()

    const preview = await rig.service().provider.previewMove(await requestFor(rig))

    expect(preview.refusal).toBe('files-refused')
  })

  it.each(['playing', 'converting', 'scanning'])('refuses while %s', async (state) => {
    const episode = (await rig.item('episode', 1)).id
    if (state === 'playing') rig.activity.hold(episode)
    if (state === 'converting') rig.activity.converting('stream', episode, 60_000)
    if (state === 'scanning') rig.settings.scanning = true

    const started = await rig.service().provider.startMove(await requestFor(rig))

    expect(started.operationId).toBeNull()
    expect(rig.has(EPISODE_1)).toBe(true)
  })

  it('refuses a file that is still arriving', async () => {
    writeFileSync(rig.path(EPISODE_2), 'arriving')
    await rig.scan()

    const preview = await rig.service().provider.previewMove(await requestFor(rig))

    expect(preview.refused).toEqual([{ name: 'Show S01E02.mkv', refusal: 'incoming' }])
  })

  it('waits for a play that started, then finishes that file', async () => {
    const episode = (await rig.item('episode', 2)).id
    let release: (() => void) | null = null
    const disk = createRelocationDisk({
      link: async (from, to) => {
        await link(from, to)
        if (to.endsWith('S01E02.mkv')) release = rig.activity.hold(episode)
      },
    })
    const waited: string[] = []
    rig.onWait = async () => {
      waited.push(existsSync(rig.path(EPISODE_2)) ? 'original there' : 'original gone')
      release?.()
    }

    const status = await move(rig.service(undefined, disk), await requestFor(rig))

    expect(waited).toEqual(['original there'])
    expect(status).toMatchObject({ state: 'done', filesKept: 0 })
    allMoved()
  })

  it('refuses the bin, another folder and a second move while one runs', async () => {
    const gate = deferred()
    const disk = createRelocationDisk({
      link: async (from, to) => {
        await gate.promise
        await link(from, to)
      },
    })
    const service = rig.service(undefined, disk)
    const request = await requestFor(rig)
    await service.provider.startMove(request)

    const { itemId, caller } = request
    const binned = await service.provider.binFiles({ itemId, stopFetching: false, caller })
    const again = await service.provider.startMove(await requestFor(rig, 'movie', 'Other'))
    const used = await service.provider.useFolder(request)

    expect(binned.moved).toBe(0)
    expect(binned.results.map((result) => result.refusal)).toContain('moving')
    expect(again).toEqual({ operationId: null, refusal: 'move-running' })
    expect(used.refusal).toBe('move-running')
    gate.resolve()
    await service.moved()
    allMoved()
  })

  /** The process dies at the n-th system call of the last step, before or after it took effect. */
  describe.each(['before', 'after'] as const)('a process that dies %s a call', (when) => {
    it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])('finishes after a restart (call %i)', async (nth) => {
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
      await rig
        .service(undefined, createRelocationDisk(io))
        .provider.startMove(await requestFor(rig))
      await died.promise

      await rig.service().recover()

      allMoved()
      await rig.scan()
      await expect(everything(rig)).resolves.toEqual(before)
      await expect(pathsOf(rig)).resolves.toEqual([rig.path(FILM), at(EPISODE_1), at(EPISODE_2)])
    })
  })

  it('moves a film that is loose in a library folder into a folder of its own', async () => {
    linkSync(rig.path(FILM), rig.path('Loose (2001).mkv'))
    await unlink(rig.path(FILM))
    await rig.scan()

    const status = await move(rig.service(), await requestFor(rig, 'movie', 'Loose (2001)'))

    expect(status?.state).toBe('done')
    expect(existsSync(join(rig.second, 'Loose (2001)', 'Loose (2001).mkv'))).toBe(true)
    expect(rig.has(SHOW_POSTER)).toBe(true)
  })

  it('keeps an empty folder that was picked when a move is not done', async () => {
    mkdirSync(join(rig.second, NEW_FOLDER))
    const disk = createRelocationDisk({
      link: async () => {
        throw Object.assign(new Error('EIO'), { code: 'EIO' })
      },
    })

    const status = await move(rig.service(undefined, disk), await requestFor(rig))

    expect(status).toMatchObject({ state: 'done', filesKept: 5 })
    expect(existsSync(join(rig.second, NEW_FOLDER))).toBe(true)
    expect(existsSync(join(rig.second, NEW_FOLDER, 'Season 01'))).toBe(false)
    for (const file of SHOW_FILES) expect(rig.has(file)).toBe(true)
  })

  it('waits for a library folder that is gone to finish the last step', async () => {
    const died = deferred()
    const disk = createRelocationDisk({
      link: async () => {
        died.resolve()
        await new Promise<never>(() => {})
      },
    })
    await rig.service(undefined, disk).provider.startMove(await requestFor(rig))
    await died.promise

    renameSync(rig.second, `${rig.second}.away`)
    await rig.service().recover()
    for (const file of SHOW_FILES) expect(rig.has(file)).toBe(true)
    renameSync(`${rig.second}.away`, rig.second)
    await rig.service().recover()

    allMoved()
  })

  it('leaves no empty folder behind a restore from the bin', async () => {
    const files = rig.service().provider
    const itemId = (await rig.item('movie')).id
    const binned = await files.binFiles({ itemId, stopFetching: false, caller: ADMIN })

    await files.restoreBinEntry({ entryId: binned.entryId ?? '', caller: ADMIN })

    expect(rig.has(FILM)).toBe(true)
    expect(existsSync(join(rig.root, '.dominevo-bin', binned.entryId ?? ''))).toBe(false)
  })

  it('leaves a picture of the folder when another title lives in it', async () => {
    rig.write('Show (2020)/Another film (2001).mkv')
    await rig.scan()

    await move(rig.service(), await requestFor(rig))

    expect(rig.has(SHOW_POSTER)).toBe(true)
    expect(existsSync(at(SUBTITLE_1))).toBe(true)
  })
})

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = (): void => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
