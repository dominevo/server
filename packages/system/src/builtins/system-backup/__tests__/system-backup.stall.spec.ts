import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Writable } from 'node:stream'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ARCHIVE_STALL_WINDOW_MS,
  BackupStalledError,
  SystemBackupService,
} from '../system-backup.service.js'

interface Line {
  readonly level: string
  readonly message: string
}

/** A sink that takes `acceptBytes` and then never calls back again: the lost-drain-wakeup symptom. */
class StuckSinkService extends SystemBackupService {
  constructor(
    dataDir: string,
    logger: IScopedLogger,
    private readonly acceptBytes: number,
  ) {
    super(dataDir, logger)
  }

  protected override openArchiveSink(): Writable {
    let taken = 0
    const accept = this.acceptBytes
    return new Writable({
      highWaterMark: 1,
      write(chunk: Buffer, _enc, callback) {
        taken += chunk.byteLength
        if (taken <= accept) callback()
        // else: the callback never comes
      },
    })
  }
}

describe('archive build watchdog', () => {
  let tmpRoot: string
  let dataDir: string

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-stall-'))
    dataDir = path.join(tmpRoot, 'data')
    fs.mkdirSync(path.join(dataDir, 'addons-data', 'big'), { recursive: true })
    // Incompressible, so the gzip stage really has bytes to push.
    fs.writeFileSync(
      path.join(dataDir, 'addons-data', 'big', 'blob.bin'),
      crypto.randomBytes(4 * 1024 * 1024),
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('aborts a build whose sink stops draining, names the bytes and the entry, and removes the partial file', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const lines: Line[] = []
    const log = (level: string) => (message: string) => {
      lines.push({ level, message })
    }
    const logger: IScopedLogger = {
      debug: log('debug'),
      info: log('info'),
      warn: log('warn'),
      error: log('error'),
      child: () => logger,
      withTags: () => logger,
    }
    const service = new StuckSinkService(dataDir, logger, 1024)
    const archivePath = path.join(tmpRoot, 'stuck.tar.gz')
    let outcome: unknown = 'pending'
    const run = service.createArchive({ archivePath, locations: ['addons-data'] }).then(
      () => {
        outcome = 'resolved'
      },
      (err: unknown) => {
        outcome = err
      },
    )
    // Let the pipeline fill up and stop, then let the clock pass the window.
    // No iteration cap: the real file reads and the gzip thread-pool work
    // take as many macrotasks as the host needs, and a cap ran out before
    // the pipeline stalled on a loaded runner. The loop ends when the
    // watchdog fires (the virtual clock advances every turn).
    while (outcome === 'pending') {
      await new Promise<void>((resolve) => setImmediate(resolve))
      await vi.advanceTimersByTimeAsync(ARCHIVE_STALL_WINDOW_MS / 4)
    }
    await run

    expect(outcome).toBeInstanceOf(BackupStalledError)
    if (!(outcome instanceof BackupStalledError)) throw new Error('unreachable')
    expect(outcome.message).toMatch(/archive build stalled at \d+ bytes after /)
    expect(outcome.lastEntry).not.toBeNull()
    expect(fs.existsSync(archivePath)).toBe(false)
    expect(lines.some((l) => l.level === 'error' && l.message.includes('stalled'))).toBe(true)
  })
})
