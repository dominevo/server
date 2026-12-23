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
  readonly meta?: unknown
}

/** A sink that takes `acceptBytes` and then never calls back again: the lost-drain-wakeup symptom. */
class StuckSinkService extends SystemBackupService {
  /** True once the sink has swallowed its allowance and is holding a write for good. */
  stuck = false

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
    const markStuck = (): void => {
      this.stuck = true
    }
    return new Writable({
      highWaterMark: 1,
      write(chunk: Buffer, _enc, callback) {
        taken += chunk.byteLength
        if (taken <= accept) callback()
        else markStuck() // the callback never comes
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

  it('aborts a build whose sink stops draining, names the bytes and the entries still open, and removes the partial file', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const lines: Line[] = []
    const log = (level: string) => (message: string, options?: { meta?: unknown }) => {
      lines.push({ level, message, meta: options?.meta })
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
      // The clock only moves once the sink really holds a write: before that the
      // build is merely slow, and a watchdog firing then would report nothing open.
      if (service.stuck) await vi.advanceTimersByTimeAsync(ARCHIVE_STALL_WINDOW_MS / 4)
    }
    await run

    expect(outcome).toBeInstanceOf(BackupStalledError)
    if (!(outcome instanceof BackupStalledError)) throw new Error('unreachable')
    expect(outcome.message).toMatch(/archive build stalled at \d+ bytes/)
    // The entries the pack really has open are named with their type — no single "culprit".
    expect(outcome.pendingEntries).toContain('addons-data/big/blob.bin (file)')
    for (const open of outcome.pendingEntries) {
      expect(outcome.message).toContain(open)
    }
    expect(fs.existsSync(archivePath)).toBe(false)
    expect(lines.some((l) => l.level === 'error' && l.message.includes('stalled'))).toBe(true)
    const stalledLine = lines.find((l) => l.level === 'error' && l.message.includes('stalled'))
    expect(JSON.stringify(stalledLine?.meta)).toContain('addons-data/big/blob.bin (file)')
  })
})
