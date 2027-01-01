/**
 * The disk probe a slow checkpoint is followed by (`fsync-probe.ts`): a
 * number when the directory can be written, `null` — never 0 — when not.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FSYNC_PROBE_FILE, probeFsyncMs } from '../fsync-probe.js'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('probeFsyncMs', () => {
  it('times one write + fsync in the directory and leaves only its own dot-file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fsync-probe-'))
    dirs.push(dir)
    const ms = probeFsyncMs(dir)
    expect(ms).not.toBeNull()
    expect(ms).toBeGreaterThanOrEqual(0)
    expect(fs.readdirSync(dir)).toEqual([FSYNC_PROBE_FILE])
    // A second probe reuses the file: it does not grow and nothing is added.
    probeFsyncMs(dir)
    expect(fs.readdirSync(dir)).toEqual([FSYNC_PROBE_FILE])
    expect(fs.statSync(path.join(dir, FSYNC_PROBE_FILE)).size).toBe(4096)
  })

  it('answers null, and does not throw, when the directory does not exist', () => {
    expect(probeFsyncMs(path.join(os.tmpdir(), 'fsync-probe-missing', 'nowhere'))).toBeNull()
  })
})
