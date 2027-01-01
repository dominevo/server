import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { libraryFoldersOf } from '../files/targets.js'
import { ITEMS } from '../rows.js'
import { everything, leaveMarks, pathsOf } from './files-marks.js'
import { ADMIN, EPISODE_1, EPISODE_2, FILM, type FilesRig, filesRig } from './files-rig.js'

describe('a folder that already has the files', () => {
  let rig: FilesRig
  beforeEach(async () => {
    rig = await filesRig()
    rig.settings.roots = [rig.root, rig.second]
    await leaveMarks(rig)
  })
  afterEach(() => rig.close())

  const idOf = (root: string): string => libraryFoldersOf([root])[0]?.id ?? ''
  const copied = (from: string, to: string): void => {
    mkdirSync(join(rig.second, to, '..'), { recursive: true })
    cpSync(rig.path(from), join(rig.second, to), { preserveTimestamps: true })
  }
  const target = async (kind: 'series' | 'movie', folderName = 'Moved show') => ({
    itemId: (await rig.item(kind)).id,
    folderId: idOf(rig.second),
    folderName,
    caller: ADMIN,
  })
  const bothEpisodes = (): void => {
    copied(EPISODE_1, 'Moved show/Season 01/Show S01E01.mkv')
    copied(EPISODE_2, 'Moved show/Season 01/Show S01E02.mkv')
  }

  it('offers the library folders, their folders and the disk', async () => {
    mkdirSync(join(rig.second, 'Other'))
    symlinkSync(rig.outside, join(rig.second, 'link'))

    const targets = await rig.service().provider.listMoveTargets({
      itemId: (await rig.item('series')).id,
      caller: ADMIN,
    })

    expect(targets.suggestedName).toBe('Show (2020)')
    expect(targets.folders.map((folder) => [folder.path, folder.current, folder.existing])).toEqual(
      [
        [rig.root, true, ['Film (2019)', 'Show (2020)']],
        [rig.second, false, ['Other']],
      ],
    )
    expect(targets.folders[1]?.freeBytes).toBeGreaterThan(0)
  })

  it('changes where the library looks and nothing else, also through a scan', async () => {
    bothEpisodes()
    const before = await everything(rig)
    const files = rig.service().provider

    const preview = await files.previewUseFolder(await target('series'))
    const applied = await files.useFolder(await target('series'))

    expect(preview).toMatchObject({ found: 2, total: 2, missing: [], refusal: null })
    expect(applied).toMatchObject({ changed: 2, refusal: null })
    expect(rig.has(EPISODE_1)).toBe(true)
    await expect(everything(rig)).resolves.toEqual(before)
    await rig.scan()
    await expect(everything(rig)).resolves.toEqual(before)
    await expect(pathsOf(rig)).resolves.toEqual([
      join(rig.root, FILM),
      join(rig.second, 'Moved show/Season 01/Show S01E01.mkv'),
      join(rig.second, 'Moved show/Season 01/Show S01E02.mkv'),
    ])
    expect(rig.rescans.count).toBe(1)
  })

  it('takes up files that were already moved by hand and catalogued as new', async () => {
    const before = await everything(rig)
    bothEpisodes()
    rmSync(rig.path('Show (2020)'), { recursive: true })

    const applied = await rig.service().provider.useFolder(await target('series'))
    await rig.scan()

    expect(applied.changed).toBe(2)
    await expect(everything(rig)).resolves.toEqual(before)
  })

  it('says which episodes the folder does not have and leaves those where they are', async () => {
    copied(EPISODE_1, 'Moved show/Season 01/Show S01E01.mkv')

    const preview = await rig.service().provider.previewUseFolder(await target('series'))
    await rig.service().provider.useFolder(await target('series'))

    expect(preview).toMatchObject({
      found: 1,
      total: 2,
      missing: [{ seasonNumber: 1, episodeNumber: 2, name: 'Show S01E02.mkv' }],
    })
    await expect(pathsOf(rig)).resolves.toContain(rig.path(EPISODE_2))
  })

  it('uses another folder for a film, under the same id', async () => {
    copied(FILM, 'A film/other name.mkv')
    const before = await everything(rig)

    const applied = await rig.service().provider.useFolder(await target('movie', 'A film'))
    await rig.scan()

    expect(applied).toMatchObject({ changed: 1, found: 1, total: 1 })
    await expect(everything(rig)).resolves.toEqual(before)
  })

  it('gives a file that arrives at the old path another id', async () => {
    bothEpisodes()
    const moved = await rig.item('episode', 1)
    await rig.service().provider.useFolder(await target('series'))
    rmSync(rig.path(EPISODE_1))
    await rig.scan()
    rig.write(EPISODE_1, 'a newcomer')
    await rig.scan()

    const rows = await rig.real.db.query(ITEMS, { where: { kind: 'episode' } })

    expect(rows.find((row) => row['id'] === moved.id)?.['filePath']).toBe(
      join(rig.second, 'Moved show/Season 01/Show S01E01.mkv'),
    )
    const newcomer = rows.find((row) => row['filePath'] === rig.path(EPISODE_1))
    expect(newcomer).toBeDefined()
    expect(newcomer?.['id']).not.toBe(moved.id)
  })

  it.each([
    ['a path for a name', 'a/b', 'bad-name'],
    ['the parent folder', '..', 'bad-name'],
    ['a hidden folder', '.dominevo-bin', 'bad-name'],
    ['a folder that is not there', 'Nowhere', 'not-a-folder'],
    ['a link that leaves the library', 'out', 'outside-library'],
    ['a folder without the files', 'Empty', 'nothing-found'],
  ])('refuses %s and writes nothing', async (_name, folderName, refusal) => {
    mkdirSync(join(rig.second, 'Empty'))
    symlinkSync(rig.outside, join(rig.second, 'out'))
    const before = await pathsOf(rig)

    const applied = await rig.service().provider.useFolder(await target('series', folderName))

    expect(applied).toMatchObject({ changed: 0, refusal })
    await expect(pathsOf(rig)).resolves.toEqual(before)
  })

  it('refuses a library folder it does not have, a scan, a play and another manager', async () => {
    bothEpisodes()
    const files = rig.service().provider
    const request = await target('series')

    await expect(files.useFolder({ ...request, folderId: 'lf_none' })).resolves.toMatchObject({
      refusal: 'unknown-folder',
    })
    rig.settings.scanning = true
    await expect(files.useFolder(request)).resolves.toMatchObject({ refusal: 'scanning' })
    rig.settings.scanning = false
    const release = rig.activity.hold((await rig.item('episode', 1)).id)
    await expect(files.useFolder(request)).resolves.toMatchObject({ refusal: 'playing' })
    release()
    const first = await rig.item('episode', 1)
    await rig.real.db.upsertMany(ITEMS, ['id'], [{ ...first, sourceId: 'arr-series' }])
    await expect(files.useFolder(request)).resolves.toMatchObject({
      refusal: 'managed-elsewhere',
    })
    expect(existsSync(rig.path(EPISODE_1))).toBe(true)
  })

  it('is for an administrator in person', async () => {
    const request = await target('series')

    await expect(
      rig.service().provider.useFolder({ ...request, caller: { userId: 'u', isAdmin: false } }),
    ).rejects.toThrow('forbidden')
  })
})
