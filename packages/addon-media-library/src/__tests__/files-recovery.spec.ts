import { readFile } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type BinDisk, binDisk } from '../files/disk.js'
import { ADMIN, EPISODE_1, type FilesRig, filesRig } from './files-rig.js'

const E1 = 'Show S01E01.mkv'

/** Rule 4: the record is written before the rename; a stop anywhere leaves a settleable state. */
describe('a stop in the middle of a bin operation', () => {
  let rig: FilesRig
  beforeEach(async () => {
    rig = await filesRig()
  })
  afterEach(() => rig.close())

  const stop = (): never => {
    throw new Error('stopped here')
  }
  /** Stops before the rename, or right after it, before the record is completed. */
  const stopping = (when: 'before' | 'after'): BinDisk => ({
    ...binDisk,
    moveIn: async (input) => {
      if (when === 'after') await binDisk.moveIn(input)
      return stop()
    },
    putBack: async (input) => {
      if (when === 'after') await binDisk.putBack(input)
      return stop()
    },
  })

  const bin = async (disk?: BinDisk) => {
    const series = await rig.item('series')
    const ids = await rig.fileIds(series.id)
    return rig.service(disk).provider.binFiles({
      itemId: series.id,
      fileIds: [ids.get(E1) ?? ''],
      stopFetching: false,
      caller: ADMIN,
    })
  }
  const entries = async () => (await rig.service().provider.listBin({ caller: ADMIN })).entries
  const records = () => rig.real.db.count('media-library:bin-files')

  it('forgets a move that never happened', async () => {
    await expect(bin(stopping('before'))).rejects.toThrow('stopped here')
    await expect(records()).resolves.toBeGreaterThan(0)

    await rig.service().recover()

    await expect(records()).resolves.toBe(0)
    await expect(entries()).resolves.toEqual([])
    expect(rig.has(EPISODE_1)).toBe(true)
  })

  it('completes the record of a move that happened, and the file can be restored', async () => {
    await expect(bin(stopping('after'))).rejects.toThrow('stopped here')
    expect(rig.has(EPISODE_1)).toBe(false)

    await rig.service().recover()

    const [entry] = await entries()
    expect(entry).toMatchObject({ files: 1 })
    await rig.service().provider.restoreBinEntry({ entryId: entry?.id ?? '', caller: ADMIN })
    await expect(readFile(rig.path(EPISODE_1), 'utf8')).resolves.toBe(EPISODE_1)
  })

  it.each([
    'before',
    'after',
  ] as const)('settles a restore stopped %s the rename without losing the file', async (when) => {
    const moved = await bin()
    await rig.scan()
    const entryId = moved.entryId ?? ''

    await expect(
      rig.service(stopping(when)).provider.restoreBinEntry({ entryId, caller: ADMIN }),
    ).rejects.toThrow('stopped here')
    await rig.service().recover()

    if (when === 'before') {
      await expect(entries()).resolves.toMatchObject([{ files: 3 }])
      await rig.service().provider.restoreBinEntry({ entryId, caller: ADMIN })
    } else {
      // The first file is in place, the others still wait in the bin.
      await expect(entries()).resolves.toMatchObject([{ files: 2 }])
    }
    expect((await rig.store.queryItems({ where: { kind: 'episode' } })).length).toBe(2)
  })
})
