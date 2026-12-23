import * as crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as net from 'node:net'
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import * as tar from 'tar'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SystemBackupService } from '../system-backup.service.js'

/** A healthy build of this tree takes milliseconds; the hole never finishes. */
const FINISH_BOUND_MS = 4_000

interface Line {
  readonly level: string
  readonly message: string
  readonly meta?: Record<string, unknown>
}

function makeLogger(lines: Line[]): IScopedLogger {
  const log =
    (level: string) =>
    (message: string, options?: { meta?: Record<string, unknown> }): void => {
      lines.push({ level, message, ...(options?.meta ? { meta: options.meta } : {}) })
    }
  const logger: IScopedLogger = {
    debug: log('debug'),
    info: log('info'),
    warn: log('warn'),
    error: log('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

/** A unix socket path is limited to ~104 bytes: a short tree, not os.tmpdir(). */
function shortTmp(): string {
  return fs.mkdtempSync('/tmp/bk-')
}

async function listen(socketPath: string): Promise<net.Server> {
  const server = net.createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, resolve)
  })
  return server
}

async function archiveNames(archivePath: string): Promise<string[]> {
  const names: string[] = []
  await tar.t({ file: archivePath, onReadEntry: (e) => names.push(e.path.replace(/^\.\//, '')) })
  return names
}

describe('an archive over a data folder holding sockets and FIFOs', () => {
  let tmpRoot: string
  let dataDir: string
  let server: net.Server | undefined

  beforeEach(async () => {
    tmpRoot = shortTmp()
    dataDir = path.join(tmpRoot, 'd')
    const folder = path.join(dataDir, 'addons-data', 'x')
    fs.mkdirSync(folder, { recursive: true })
    // Three incompressible files BEFORE the special entries in walk order.
    for (const name of ['a.bin', 'b.bin', 'c.bin']) {
      fs.writeFileSync(path.join(folder, name), crypto.randomBytes(200 * 1024))
    }
    server = await listen(path.join(folder, 'live.sock'))
    execFileSync('mkfifo', [path.join(folder, 'pipe.fifo')])
    fs.symlinkSync(path.join(folder, 'live.sock'), path.join(folder, 'link-to.sock'))
    fs.symlinkSync(path.join(folder, 'a.bin'), path.join(folder, 'link-to.bin'))
  })

  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('finishes, carries the regular neighbours, skips the special ones and the manifest agrees', async () => {
    const lines: Line[] = []
    const service = new SystemBackupService(dataDir, makeLogger(lines))
    const archivePath = path.join(tmpRoot, 'out.tar.gz')
    const abort = new AbortController()
    const run = service.createArchive({
      archivePath,
      locations: ['addons-data'],
      signal: abort.signal,
    })
    // With the hole the pack never finishes: bound the wait, then cancel the run.
    const bound = setTimeout(() => abort.abort(), FINISH_BOUND_MS)
    const outcome = await run.finally(() => clearTimeout(bound))

    const names = await archiveNames(archivePath)
    for (const kept of ['a.bin', 'b.bin', 'c.bin', 'link-to.bin']) {
      expect(names).toContain(`addons-data/x/${kept}`)
    }
    for (const skipped of ['live.sock', 'pipe.fifo', 'link-to.sock']) {
      expect(names).not.toContain(`addons-data/x/${skipped}`)
    }

    const listed = outcome.manifest.entries.map((e) => e.path)
    expect(listed).toContain('addons-data/x/a.bin')
    for (const skipped of ['live.sock', 'pipe.fifo', 'link-to.sock']) {
      expect(listed).not.toContain(`addons-data/x/${skipped}`)
    }

    const skippedLines = lines.filter(
      (l) => l.level === 'info' && l.message.includes('cannot be archived'),
    )
    const types = new Map(skippedLines.map((l) => [String(l.meta?.['path']), l.meta?.['type']]))
    expect(types.get('addons-data/x/live.sock')).toBe('socket')
    expect(types.get('addons-data/x/pipe.fifo')).toBe('fifo')
    expect(skippedLines.length).toBe(types.size)
  })
})
