import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emptyLastRun } from '../clean-up.js'
import { DISK_LIMIT_BYTES, diskRefusalOf, readDiskSpace } from '../disk-budget.js'
import { ConversionSettingsSchema, sessionsFolderOf } from '../settings.js'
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
    expect(settings).toEqual({ enabled: true, tempFolder: '' })
    expect(sessionsFolderOf(settings, '/data/x')).toBe(join('/data/x', 'sessions'))
    expect(sessionsFolderOf({ ...settings, tempFolder: ' /mnt/fast ' }, '/data/x')).toBe(
      join('/mnt/fast', 'dominevo-conversion'),
    )
  })

  it('a start deletes what the last run left, and nothing beside it', async () => {
    const chosen = mkdtempSync(join(tmpdir(), 'convert-boot-'))
    const dir = sessionsFolderOf({ enabled: true, tempFolder: chosen }, '/data/x')
    mkdirSync(join(dir, 'old-session'), { recursive: true })
    writeFileSync(join(dir, 'old-session', 's3.m4s.part'), 'half')
    writeFileSync(join(chosen, 'holiday.mkv'), 'mine')
    const logger = recordingLogger()
    await emptyLastRun(new Set([join(chosen, 'never-there'), dir]), logger)
    expect(existsSync(dir)).toBe(false)
    expect(existsSync(join(chosen, 'holiday.mkv'))).toBe(true)
    expect(logger.lines).toEqual([])
    rmSync(chosen, { recursive: true })
  })
})
