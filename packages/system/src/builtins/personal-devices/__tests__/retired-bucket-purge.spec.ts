import { mkdirSync, mkdtempSync, existsSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import { purgeRetiredBuckets, type RetiredKindPort } from '../retired/retired-bucket-purge.js'

function logger(): IScopedLogger {
  const log = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => log,
  }
  return log as unknown as IScopedLogger
}

function memoryKind(
  name: string,
  rows: string[],
  failRead = false,
): RetiredKindPort & { rows: string[]; deleteCalls: number } {
  const port = {
    name,
    rows,
    deleteCalls: 0,
    ids: async (limit: number) => {
      if (failRead) throw new Error('db busy')
      return rows.slice(0, limit)
    },
    deleteMany: async (ids: readonly string[]) => {
      port.deleteCalls += 1
      let n = 0
      for (const id of ids) {
        const at = rows.indexOf(id)
        if (at >= 0) {
          rows.splice(at, 1)
          n += 1
        }
      }
      return n
    },
    count: async () => rows.length,
  }
  return port
}

const dirs: string[] = []
function dataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bucket-purge-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('purgeRetiredBuckets', () => {
  it('empties every kind across pages and removes the asset directory', async () => {
    const dir = dataDir()
    mkdirSync(join(dir, 'bucket-assets'))
    writeFileSync(join(dir, 'bucket-assets', 'a.bin'), 'x')
    const big = memoryKind(
      'notification-bucket-posts',
      Array.from({ length: 450 }, (_, i) => `p${i}`),
    )
    const small = memoryKind('notification-buckets', ['b1', 'b2'])
    const report = await purgeRetiredBuckets({
      kinds: [small, big],
      dataDir: dir,
      logger: logger(),
    })
    expect(report).toEqual({ deleted: 452, assetsRemoved: true })
    expect(big.rows).toEqual([])
    expect(small.rows).toEqual([])
    expect(existsSync(join(dir, 'bucket-assets'))).toBe(false)
  })

  it('a second run is a silent no-op', async () => {
    const dir = dataDir()
    const log = logger()
    const kind = memoryKind('notification-buckets', ['b1'])
    const ports = {
      kinds: [kind],
      dataDir: dir,
      logger: log,
    }
    await purgeRetiredBuckets(ports)
    vi.mocked(log.info).mockClear()
    expect(await purgeRetiredBuckets(ports)).toEqual({
      deleted: 0,
      assetsRemoved: false,
    })
    expect(log.info).not.toHaveBeenCalled()
  })

  it('a failed read deletes nothing from that kind and still purges the others', async () => {
    const dir = dataDir()
    const broken = memoryKind('notification-buckets', ['b1'], true)
    const fine = memoryKind('notification-bucket-posts', ['p1'])
    const log = logger()
    const report = await purgeRetiredBuckets({
      kinds: [broken, fine],
      dataDir: dir,
      logger: log,
    })
    expect(broken.rows).toEqual(['b1'])
    expect(broken.deleteCalls).toBe(0)
    expect(fine.rows).toEqual([])
    expect(report.deleted).toBe(1)
    expect(log.warn).toHaveBeenCalled()
  })

  it('never follows a symlinked bucket-assets', async () => {
    const dir = dataDir()
    const elsewhere = dataDir()
    writeFileSync(join(elsewhere, 'keep.txt'), 'keep')
    symlinkSync(elsewhere, join(dir, 'bucket-assets'))
    const report = await purgeRetiredBuckets({
      kinds: [],
      dataDir: dir,
      logger: logger(),
    })
    expect(report.assetsRemoved).toBe(false)
    expect(existsSync(join(elsewhere, 'keep.txt'))).toBe(true)
  })

  it('warns when rows remain after the purge', async () => {
    const dir = dataDir()
    const stuck: RetiredKindPort = {
      name: 'notification-buckets',
      ids: vi.fn().mockResolvedValueOnce(['b1']).mockResolvedValue([]),
      deleteMany: async () => 1,
      count: async () => 3,
    }
    const log = logger()
    await purgeRetiredBuckets({
      kinds: [stuck],
      dataDir: dir,
      logger: log,
    })
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('rows remain'), expect.anything())
  })
})
