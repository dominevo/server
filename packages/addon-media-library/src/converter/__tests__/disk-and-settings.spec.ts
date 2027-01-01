import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emptyChosenFolder } from '../clean-up.js'
import { DISK_LIMIT_BYTES, diskRefusalOf, readDiskSpace } from '../disk-budget.js'
import {
  assertMaxEncodes,
  ConversionSettingsSchema,
  ownFolderIn,
  sessionsFolderOf,
} from '../settings.js'
import { recordingLogger } from './fixtures.js'

const GB = 1024 ** 3
const roomy = { freeBytes: 500 * GB, totalBytes: 1000 * GB }

describe('the disk', () => {
  it('refuses over the limit, under the floor, and when nobody knows', () => {
    const ask = { usedBytes: 0, expectedBytes: GB, space: roomy }
    expect(diskRefusalOf(ask)).toBeNull()
    expect(diskRefusalOf({ ...ask, usedBytes: DISK_LIMIT_BYTES })).toBe('disk-full')
    expect(diskRefusalOf({ ...ask, space: { ...roomy, freeBytes: 100.5 * GB } })).toBe('disk-full')
    expect(diskRefusalOf({ ...ask, space: null })).toBe('disk-unknown')
  })

  it('a reading that failed is null, not 0', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'convert-disk-'))
    expect((await readDiskSpace(dir))?.totalBytes).toBeGreaterThan(0)
    rmSync(dir, { recursive: true })
    expect(await readDiskSpace(dir)).toBeNull()
  })

  it('writes and empties a folder of its own, never the one that was chosen', () => {
    const settings = ConversionSettingsSchema.parse({})
    expect(settings).toEqual({ enabled: true, maxConversions: 2, maxEncodes: 2, tempFolder: '' })
    expect(sessionsFolderOf(settings, '/data/x', 'hub-a')).toBe(join('/data/x', 'sessions'))
    const shared = { ...settings, tempFolder: ' /mnt/fast ' }
    expect(sessionsFolderOf(shared, '/data/x', 'hub-a')).toBe(
      join('/mnt/fast', 'dominevo-conversion', 'hub-a'),
    )
    // Two hubs that share the folder do not share what is in it.
    expect(sessionsFolderOf(shared, '/data/x', 'hub-b')).not.toBe(
      sessionsFolderOf(shared, '/data/x', 'hub-a'),
    )
    // Refused when it is saved; one stored in another way is not followed either.
    expect(sessionsFolderOf({ ...settings, tempFolder: 'tmp' }, '/data/x', 'hub-a')).toBe(
      join('/data/x', 'sessions'),
    )
  })

  it('a stored number of conversions that is none does not keep the rest from being read', () => {
    for (const maxConversions of [0, 2.5, 99, '3', null])
      expect(ConversionSettingsSchema.parse({ maxConversions, tempFolder: '/a' })).toEqual({
        ...{ enabled: true, maxConversions: 2, maxEncodes: 2, tempFolder: '/a' },
      })
  })

  it('smaller pictures at once: none is a choice, a stored number that is none is the default', () => {
    expect(ConversionSettingsSchema.parse({ maxEncodes: 0 }).maxEncodes).toBe(0)
    for (const maxEncodes of [-1, 1.5, 99, '2', null])
      expect(ConversionSettingsSchema.parse({ maxEncodes }).maxEncodes).toBe(2)
    expect(() => assertMaxEncodes(0)).not.toThrow()
    expect(() => assertMaxEncodes(undefined)).not.toThrow()
    expect(() => assertMaxEncodes(9)).toThrow('from 0 to 8')
  })

  it.each([
    '',
    '.',
    '..',
    'films',
    '../../films',
    './a',
    '~/films',
  ])('names no folder of its own in %j, which is not a full path', (chosen) => {
    expect(ownFolderIn(chosen, 'hub-a')).toBeNull()
  })

  it('a parent inside a full path changes where, never what its folder is called', () => {
    for (const chosen of ['/films', '/films/a/..', '/films/..', '/'])
      expect(ownFolderIn(chosen, 'hub-a')).toMatch(/^\/(films\/)?dominevo-conversion\/hub-a$/)
  })

  it('a start deletes what the last run left, and nothing beside it', async () => {
    const id = '6f1c1b0e-6f0a-4d0e-9a53-0d6a0f5f2b11'
    const chosen = mkdtempSync(join(tmpdir(), 'convert-boot-'))
    const dir = sessionsFolderOf(
      ConversionSettingsSchema.parse({ tempFolder: chosen }),
      '/data/x',
      id,
    )
    const old = join(dir, '0b8f6d0c-3d0e-4c55-8f43-6f3f1f0f7a22')
    mkdirSync(old, { recursive: true })
    writeFileSync(join(old, 's3.m4s.part'), 'half')
    writeFileSync(join(chosen, 'holiday.mkv'), 'mine')
    const logger = recordingLogger()
    expect(await emptyChosenFolder(join(chosen, 'never-there'), id, logger)).toBe(true)
    expect(await emptyChosenFolder(chosen, id, logger)).toBe(true)
    expect(existsSync(dir)).toBe(false)
    expect(existsSync(join(chosen, 'holiday.mkv'))).toBe(true)
    expect(logger.lines).toEqual([])
    rmSync(chosen, { recursive: true })
  })
})
