/**
 * Volume capacity for one recordings location, and the rule that a volume
 * which will not answer must SAY SO.
 *
 * The failure path is the whole point: a network root that stops responding
 * used to produce `{ availableBytes: null, totalBytes: null }` from a bare
 * `catch {}` — indistinguishable from a filesystem that has no notion of
 * capacity, and invisible in the logs. The reason travels with the answer so
 * the provider can log it against the location.
 */
import { describe, expect, it } from 'vitest'
import { readLocationCapacity, type StatfsFn } from '../location-capacity.js'

const okStatfs: StatfsFn = async () => ({ bsize: 4_096, bavail: 250_000, blocks: 1_000_000 })

describe('readLocationCapacity', () => {
  it('derives free/total from bsize × bavail / bsize × blocks', async () => {
    const cap = await readLocationCapacity('/mnt/recordings', okStatfs)
    expect(cap).toEqual({
      availableBytes: 4_096 * 250_000,
      totalBytes: 4_096 * 1_000_000,
    })
  })

  it('statfs of the root it was asked about, not of anything else', async () => {
    const seen: string[] = []
    await readLocationCapacity('/mnt/nas', async (root) => {
      seen.push(root)
      return { bsize: 512, bavail: 1, blocks: 2 }
    })
    expect(seen).toEqual(['/mnt/nas'])
  })

  it('a volume that will not answer yields nulls AND the reason — never a throw', async () => {
    const cap = await readLocationCapacity('/mnt/dead-nas', async () => {
      throw new Error('EIO: i/o error, statfs')
    })
    expect(cap.availableBytes).toBeNull()
    expect(cap.totalBytes).toBeNull()
    expect(cap.error).toContain('EIO')
  })

  it('a successful read carries no error — "unknown" and "failed" stay distinguishable', async () => {
    const cap = await readLocationCapacity('/mnt/recordings', okStatfs)
    expect(cap.error).toBeUndefined()
  })

  describe('a class subtree that does not exist yet (fresh install)', () => {
    const enoent = (target: string): NodeJS.ErrnoException =>
      Object.assign(new Error(`ENOENT: no such file or directory, statfs '${target}'`), {
        code: 'ENOENT',
      })

    /** Only these paths exist; everything else is ENOENT. */
    const existing = (...paths: string[]): StatfsFn => {
      return async (target) => {
        if (!paths.includes(target)) throw enoent(target)
        return { bsize: 4_096, bavail: 250_000, blocks: 1_000_000 }
      }
    }

    it('measures the nearest EXISTING ancestor — a missing directory can only be created on its filesystem', async () => {
      const seen: string[] = []
      const inner = existing('/recordings')
      const cap = await readLocationCapacity('/recordings/recordings', async (t) => {
        seen.push(t)
        return inner(t)
      })
      expect(seen).toEqual(['/recordings/recordings', '/recordings'])
      expect(cap.availableBytes).toBe(4_096 * 250_000)
      expect(cap.totalBytes).toBe(4_096 * 1_000_000)
      expect(cap.error).toBeUndefined()
      expect(cap.measuredAt).toBe('/recordings')
    })

    it('climbs more than one level when several are missing', async () => {
      const cap = await readLocationCapacity('/mnt/nas/recordings/high', existing('/mnt/nas'))
      expect(cap.measuredAt).toBe('/mnt/nas')
      expect(cap.availableBytes).not.toBeNull()
    })

    it('the subtree itself, when it exists, is what is measured (no measuredAt)', async () => {
      const cap = await readLocationCapacity(
        '/recordings/recordings',
        existing('/recordings/recordings', '/recordings'),
      )
      expect(cap.measuredAt).toBeUndefined()
    })

    it('nothing on the path exists → unknown WITH the original reason', async () => {
      const cap = await readLocationCapacity('/gone/recordings', existing())
      expect(cap.availableBytes).toBeNull()
      expect(cap.error).toContain('/gone/recordings')
    })

    it('a REAL failure on the subtree (EIO) does not climb — it is unknown, with the reason', async () => {
      const seen: string[] = []
      const cap = await readLocationCapacity('/recordings/recordings', async (t) => {
        seen.push(t)
        throw Object.assign(new Error('EIO: i/o error, statfs'), { code: 'EIO' })
      })
      expect(seen).toEqual(['/recordings/recordings'])
      expect(cap.availableBytes).toBeNull()
      expect(cap.error).toContain('EIO')
    })

    it('a real failure on an ancestor (EACCES) is unknown, not "the subtree is missing"', async () => {
      const cap = await readLocationCapacity('/recordings/recordings', async (t) => {
        if (t === '/recordings') {
          throw Object.assign(new Error('EACCES: permission denied, statfs'), { code: 'EACCES' })
        }
        throw enoent(t)
      })
      expect(cap.availableBytes).toBeNull()
      expect(cap.error).toContain('EACCES')
    })
  })
})
