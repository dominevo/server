import { copyFile, link, readFile, rename, writeFile } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ADMIN, EPISODE_1, type FilesRig, filesRig } from './files-rig.js'

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...real,
    link: vi.fn(real.link),
    rename: vi.fn(real.rename),
    copyFile: vi.fn(real.copyFile),
  }
})

const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
const failure = (code: string) => Object.assign(new Error(code), { code })
const E1 = 'Show S01E01.mkv'

/** What the disk answers that a temporary folder cannot be made to answer. */
describe('a disk that misbehaves', () => {
  let rig: FilesRig
  beforeEach(async () => {
    rig = await filesRig()
    vi.mocked(link).mockImplementation(actual.link)
    vi.mocked(rename).mockImplementation(actual.rename)
    vi.mocked(copyFile).mockImplementation(actual.copyFile)
  })
  afterEach(() => rig.close())

  const binFirst = async () => {
    const series = await rig.item('series')
    const ids = await rig.fileIds(series.id)
    return rig.service().provider.binFiles({
      itemId: series.id,
      fileIds: [ids.get(E1) ?? ''],
      stopFetching: false,
      caller: ADMIN,
    })
  }
  const restore = (entryId: string | null) =>
    rig.service().provider.restoreBinEntry({ entryId: entryId ?? '', caller: ADMIN })
  const held = async () => (await rig.service().provider.listBin({ caller: ADMIN })).entries

  it('keeps the bin copy when a link answers done and made no second name', async () => {
    const moved = await binFirst()
    vi.mocked(link).mockResolvedValue(undefined)

    const restored = await restore(moved.entryId)

    expect(restored.restored).toBe(0)
    await expect(held()).resolves.toMatchObject([{ files: 3 }])
  })

  it('restores by a new copy, never by a rename, where there are no hard links', async () => {
    const moved = await binFirst()
    vi.mocked(link).mockRejectedValue(failure('ENOTSUP'))
    vi.mocked(rename).mockClear()

    await expect(restore(moved.entryId)).resolves.toMatchObject({ restored: 3 })

    expect(rename).not.toHaveBeenCalled()
    await expect(readFile(rig.path(EPISODE_1), 'utf8')).resolves.toBe(EPISODE_1)
    await expect(held()).resolves.toEqual([])
  })

  it('keeps the bin copy when the new copy is not the same file', async () => {
    const moved = await binFirst()
    vi.mocked(link).mockRejectedValue(failure('ENOTSUP'))
    vi.mocked(rename).mockRejectedValue(failure('EIO'))
    vi.mocked(copyFile).mockImplementation(async (_from, to) => writeFile(to, 'short'))

    await expect(restore(moved.entryId)).resolves.toMatchObject({ restored: 0 })

    await expect(held()).resolves.toMatchObject([{ files: 3 }])
    expect(rig.has(EPISODE_1)).toBe(false)
  })

  it('takes a rename that answered an error and moved the file for a move', async () => {
    vi.mocked(rename).mockImplementation(async (from, to) => {
      await actual.rename(from, to)
      throw failure('EIO')
    })

    const moved = await binFirst()

    expect(moved.moved).toBe(3)
    await expect(held()).resolves.toMatchObject([{ files: 3 }])
  })

  it('names a file that is on another disk than its library folder', async () => {
    vi.mocked(rename).mockRejectedValue(failure('EXDEV'))

    const moved = await binFirst()

    expect(moved.results.map((result) => result.refusal)).toContain('other-disk')
    expect(rig.has(EPISODE_1)).toBe(true)
  })
})
