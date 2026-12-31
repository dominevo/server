import { existsSync, linkSync, renameSync, symlinkSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type BinDisk, binDisk } from '../files/disk.js'
import {
  ADMIN,
  DAY,
  EPISODE_1,
  EPISODE_2,
  FILM,
  type FilesRig,
  filesRig,
  SHOW_POSTER,
} from './files-rig.js'

const BIN = '.dominevo-bin'
const COPY = 'Film (2019)/Film (2019) - second.mkv'

let rig: FilesRig
beforeEach(async () => {
  rig = await filesRig()
})
afterEach(() => rig.close())

const held = async () => (await rig.service().provider.listBin({ caller: ADMIN })).entries
const titleOf = (itemId: string) => rig.service().provider.getTitleFiles({ itemId, caller: ADMIN })
const binAll = async (itemId: string, stopFetching = false, disk?: BinDisk) =>
  rig.service(disk).provider.binFiles({ itemId, stopFetching, caller: ADMIN })
const binSeries = async () => binAll((await rig.item('series')).id)
const warnings = (fragment: string) =>
  rig.logger.lines.filter((line) => line.level === 'warn' && line.message.includes(fragment))

describe('one real file, two paths', () => {
  it('counts a file reached through a linked folder once, never as a duplicate', async () => {
    const movie = await rig.item('movie')
    symlinkSync(rig.path('Film (2019)'), rig.path('alias'))
    await rig.addRow(movie, rig.path('alias/Film (2019).mkv'))

    const title = await titleOf(movie.id)

    expect(title.fileCount).toBe(1)
    expect(title.seasons[0]?.files[0]?.duplicate).toBe(false)
  })

  it('counts two names of one file once', async () => {
    const movie = await rig.item('movie')
    linkSync(rig.path(FILM), rig.path(COPY))
    await rig.addRow(movie, rig.path(COPY))

    await expect(titleOf(movie.id)).resolves.toMatchObject({ fileCount: 1 })
  })

  it('does not move a duplicate once the other real copy is gone', async () => {
    const movie = await rig.item('movie')
    rig.write(COPY, 'a second copy')
    await rig.addRow(movie, rig.path(COPY))
    const title = await titleOf(movie.id)
    const chosen = title.seasons[0]?.files.find((file) => file.name === 'Film (2019).mkv')
    expect(chosen?.duplicate).toBe(true)
    let asked = 0
    Object.defineProperty(rig.settings, 'scanning', {
      get: () => {
        asked += 1
        // The other copy leaves between the checks and the move.
        if (asked === 2) renameSync(rig.path(COPY), join(rig.outside, 'taken.mkv'))
        return false
      },
    })

    const moved = await rig.service().provider.binFiles({
      itemId: movie.id,
      fileIds: [chosen?.id ?? ''],
      stopFetching: false,
      caller: ADMIN,
    })

    expect(moved.results).toMatchObject([{ refusal: 'last-copy' }])
    expect(rig.has(FILM)).toBe(true)
  })
})

describe('expiry never surprises', () => {
  it('keeps the days an entry was promised when the setting is lowered', async () => {
    await binSeries()
    rig.settings.keepDays = 1

    await rig.days(5)

    await expect(held()).resolves.toMatchObject([{ daysLeft: 25 }])
  })

  it('lengthens an entry when the setting is raised, for good', async () => {
    await binSeries()
    rig.settings.keepDays = 40
    await rig.days(1)
    rig.settings.keepDays = 30

    await rig.days(1)

    await expect(held()).resolves.toMatchObject([{ daysLeft: 38 }])
  })

  it('adds at most a day for a clock that jumped, and nothing for one that went back', async () => {
    await binSeries()

    rig.clock.offset = 400 * DAY
    await rig.service().expire()
    await expect(held()).resolves.toMatchObject([{ daysLeft: 29 }])

    rig.clock.offset = 100 * DAY
    await rig.service().expire()
    await expect(held()).resolves.toMatchObject([{ daysLeft: 29 }])
  })
})

describe('stop fetching needs the whole title', () => {
  it.each([
    ['one video is not on disk', [EPISODE_2]],
    ['no video is on disk', [EPISODE_1, EPISODE_2]],
  ])('does not unfollow when %s', async (_why, gone) => {
    const series = await rig.followSeries()
    for (const [index, file] of gone.entries()) {
      renameSync(rig.path(file), join(rig.outside, `${index}.mkv`))
    }

    const preview = await rig
      .service()
      .provider.previewFileBin({ itemId: series.id, caller: ADMIN })
    const moved = await binAll(series.id, true)

    expect(preview.stopFetching).toBe('unavailable')
    expect(moved.stoppedFetching).toBe(false)
    expect(rig.unfollowed).toEqual([])
  })
})

describe('a throw after files moved', () => {
  /** Renames every file, and throws after the second one. */
  const failingSecond = (): BinDisk => {
    let calls = 0
    return {
      ...binDisk,
      moveIn: async (input) => {
        const written = await binDisk.moveIn(input)
        calls += 1
        if (calls === 2) throw new Error('database is busy')
        return written
      },
    }
  }

  it('is still written down, rescanned and settled at the next pass', async () => {
    const series = await rig.item('series')

    await expect(binAll(series.id, false, failingSecond())).rejects.toThrow('database is busy')

    const history = await rig.service().provider.listFileHistory({ caller: ADMIN })
    expect(history).toMatchObject([{ operation: 'bin', files: 1 }])
    expect(rig.audit.events.map((event) => event.action)).toContain('files-bin')
    expect(rig.rescans.count).toBe(1)

    await rig.service().expire()
    await expect(held()).resolves.toMatchObject([{ files: 2 }])
  })

  it('leaves alone what an operation is still moving', async () => {
    const series = await rig.item('series')
    let release = (): void => {}
    let reached = (): void => {}
    const waiting = new Promise<void>((resolve) => {
      release = resolve
    })
    const started = new Promise<void>((resolve) => {
      reached = resolve
    })
    const service = rig.service({
      ...binDisk,
      moveIn: async (input) => {
        reached()
        await waiting
        return binDisk.moveIn(input)
      },
    })
    const moving = service.provider.binFiles({
      itemId: series.id,
      stopFetching: false,
      caller: ADMIN,
    })
    await started

    const pass = service.expire()
    release()
    await Promise.all([moving, pass])

    await expect(held()).resolves.toMatchObject([{ files: 4 }])
  })
})

describe('where the bin is', () => {
  it('keeps everything while the disk of the bin is away', async () => {
    await binSeries()
    renameSync(rig.path(BIN), join(rig.outside, BIN))

    await rig.days(40)
    const emptied = await rig.service().provider.emptyBin({ caller: ADMIN })
    await rig.service().recover()

    expect(emptied.removed).toBe(0)
    await expect(held()).resolves.toMatchObject([{ files: 4 }])
  })

  it('uses the bin of the innermost library folder', async () => {
    rig.settings.roots = [rig.root, rig.path('Show (2020)')]

    const moved = await binSeries()

    expect(existsSync(join(rig.path('Show (2020)'), BIN))).toBe(true)
    expect(existsSync(rig.path(BIN))).toBe(false)
    await rig.service().provider.restoreBinEntry({ entryId: moved.entryId ?? '', caller: ADMIN })
    await expect(readFile(rig.path(EPISODE_1), 'utf8')).resolves.toBe(EPISODE_1)
    expect(rig.has(SHOW_POSTER)).toBe(true)
  })

  it('says that an entry of a folder no longer configured is one', async () => {
    await binSeries()
    await expect(held()).resolves.toMatchObject([{ folder: 'configured' }])

    rig.settings.roots = [rig.outside]

    await expect(held()).resolves.toMatchObject([{ folder: 'not-configured', files: 4 }])
  })
})

describe('what is dropped is said, once', () => {
  it('logs the videos of a title that are not on disk', async () => {
    const series = await rig.item('series')
    renameSync(rig.path(EPISODE_1), join(rig.outside, '1.mkv'))
    renameSync(rig.path(EPISODE_2), join(rig.outside, '2.mkv'))

    await titleOf(series.id)

    expect(warnings('not found on disk')).toMatchObject([
      { tags: { itemId: series.id }, meta: { count: 2 } },
    ])
  })

  it('logs a library folder that cannot be reached', async () => {
    const series = await rig.item('series')
    rig.settings.roots = [rig.root, join(rig.outside, 'nowhere')]

    await binAll(series.id)

    expect(warnings('library folder not reachable')).toMatchObject([{ meta: { count: 1 } }])
  })
})
