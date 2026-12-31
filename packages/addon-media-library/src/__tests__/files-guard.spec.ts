import { symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { lstat, mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BIN_DIR, binDisk, checkLibraryFile } from '../files/disk.js'
import { EPISODE_1, type FilesRig, filesRig } from './files-rig.js'

/** Rule 1: what is renamed is a regular file, inside the library, that the index knows. */
describe('the guard before a write', () => {
  let rig: FilesRig
  beforeEach(async () => {
    rig = await filesRig()
  })
  afterEach(() => rig.close())

  const known = async (path: string) => {
    const found = await lstat(path)
    return { sizeBytes: found.size, mtimeMs: Math.floor(found.mtimeMs) }
  }
  const moveIn = async (path: string, expected: { sizeBytes: number; mtimeMs: number }) =>
    binDisk.moveIn({
      path,
      roots: [rig.root],
      expected,
      binPath: join(await realRoot(), BIN_DIR, 'entry', 'moved.mkv'),
    })
  const realRoot = async () => {
    const checked = await checkLibraryFile(
      rig.path(EPISODE_1),
      [rig.root],
      await known(rig.path(EPISODE_1)),
    )
    if (!checked.ok) throw new Error(checked.refusal)
    return checked.value.root
  }

  it('refuses a link that points outside the library, and leaves the target alone', async () => {
    const target = join(rig.outside, 'secret.mkv')
    writeFileSync(target, 'not of the library')
    const link = rig.path('Film (2019)/linked.mkv')
    symlinkSync(target, link)

    const written = await moveIn(link, await known(target))

    expect(written).toEqual({ ok: false, refusal: 'not-a-file' })
    await expect(readFile(target, 'utf8')).resolves.toBe('not of the library')
  })

  it('refuses a file reached through a folder link that leaves the library', async () => {
    const target = join(rig.outside, 'secret.mkv')
    writeFileSync(target, 'not of the library')
    symlinkSync(rig.outside, rig.path('elsewhere'))

    const written = await moveIn(rig.path('elsewhere/secret.mkv'), await known(target))

    expect(written).toEqual({ ok: false, refusal: 'outside-library' })
    await expect(readFile(target, 'utf8')).resolves.toBe('not of the library')
  })

  it('refuses a file replaced since the index, by size and by date', async () => {
    const path = rig.path(EPISODE_1)
    const indexed = await known(path)
    writeFileSync(path, 'another file altogether, longer than the one the index read')

    await expect(moveIn(path, indexed)).resolves.toEqual({ ok: false, refusal: 'changed' })

    writeFileSync(path, EPISODE_1)
    utimesSync(path, new Date('2021-01-01'), new Date('2021-01-01'))
    await expect(moveIn(path, indexed)).resolves.toEqual({ ok: false, refusal: 'changed' })
    expect(rig.has(EPISODE_1)).toBe(true)
  })

  it('refuses a file that already sits in a bin', async () => {
    const inBin = rig.path(`${BIN_DIR}/entry/old.mkv`)
    await mkdir(join(inBin, '..'), { recursive: true })
    writeFileSync(inBin, 'binned')

    const written = await moveIn(inBin, await known(inBin))

    expect(written).toEqual({ ok: false, refusal: 'outside-library' })
  })

  it('never deletes outside a bin, whatever it is asked', async () => {
    const path = rig.path(EPISODE_1)
    await mkdir(rig.path(BIN_DIR), { recursive: true })

    const removed = await binDisk.remove({
      binPath: path,
      roots: [rig.root],
      expected: await known(path),
    })

    expect(removed.ok).toBe(false)
    expect(rig.has(EPISODE_1)).toBe(true)
  })

  it('does not delete through a bin that is a link to another folder', async () => {
    const victim = join(rig.outside, 'entry', 'a.mkv')
    await mkdir(join(rig.outside, 'entry'), { recursive: true })
    writeFileSync(victim, 'keep')
    await rm(rig.path(BIN_DIR), { recursive: true, force: true })
    symlinkSync(rig.outside, rig.path(BIN_DIR))
    const root = await realRoot()

    const removed = await binDisk.remove({
      binPath: join(root, BIN_DIR, 'entry', 'a.mkv'),
      roots: [rig.root],
      expected: await known(victim),
    })

    expect(removed.ok).toBe(false)
    await expect(readFile(victim, 'utf8')).resolves.toBe('keep')
  })
})
