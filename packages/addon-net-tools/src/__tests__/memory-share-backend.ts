import { Readable, Writable } from 'node:stream'
import type { ShareBackend } from '../reach/share-backend.js'

/** A share whose files are in memory; reads are produced on demand, so a slow consumer slows the producer. */
export interface MemoryShare {
  readonly backend: ShareBackend
  readonly files: Map<string, Buffer>
  /** Reads opened, and how many of them were cut before the end. */
  readonly reads: { opened: number; cut: number; closed: number }
  readonly writes: { opened: number; discarded: number; closed: number }
  /** Largest number of bytes the producer ran ahead of what its consumer had taken. */
  readonly produced: { total: number }
}

const CHUNK = 32 * 1024

export function memoryShare(initial: Record<string, Buffer> = {}): MemoryShare {
  const files = new Map<string, Buffer>(Object.entries(initial))
  const reads = { opened: 0, cut: 0, closed: 0 }
  const writes = { opened: 0, discarded: 0, closed: 0 }
  const produced = { total: 0 }
  const unused = async (): Promise<never> => {
    throw new Error('unused')
  }
  const backend: ShareBackend = {
    protocol: 'sftp',
    list: unused,
    rename: unused,
    remove: unused,
    mkdir: unused,
    probe: unused,
    stat: async (_c, path) => {
      const bytes = files.get(path)
      if (bytes === undefined)
        return { kind: 'refused', reason: 'not-found', detail: 'no such file' }
      return {
        kind: 'file',
        name: path.split('/').pop() ?? path,
        size: bytes.length,
        modifiedAt: 1_700_000_000_000,
        writable: 'unknown',
      }
    },
    saveText: unused,
    openRead: async (_c, path, span) => {
      const whole = files.get(path)
      const bytes =
        span === undefined ? whole : whole?.subarray(span.start, span.start + span.length)
      if (bytes === undefined)
        return { kind: 'refused', reason: 'not-found', detail: 'no such file' }
      reads.opened += 1
      let at = 0
      const stream = new Readable({
        highWaterMark: CHUNK,
        read() {
          if (at >= bytes.length) return this.push(null)
          const next = bytes.subarray(at, at + CHUNK)
          at += next.length
          produced.total += next.length
          this.push(next)
        },
      })
      stream.once('close', () => {
        if (at < bytes.length) reads.cut += 1
      })
      return {
        kind: 'stream',
        stream,
        close: () => {
          reads.closed += 1
        },
      }
    },
    openWrite: async (_c, path, mode) => {
      if (mode === 'create' && files.has(path))
        return { kind: 'refused', reason: 'exists', detail: 'already there' }
      writes.opened += 1
      const chunks: Buffer[] = []
      let created = false
      const stream = new Writable({
        write(chunk: Buffer, _enc, done) {
          chunks.push(Buffer.from(chunk))
          done()
        },
        final(done) {
          // `replace` fills the staged copy; the target changes only at `commit`.
          files.set(mode === 'replace' ? `${path}.part` : path, Buffer.concat(chunks))
          created = true
          done()
        },
      })
      return {
        kind: 'stream',
        stream,
        lostAccess: null,
        discard: async () => {
          writes.discarded += 1
          if (!created) return { kind: 'not-created' }
          files.delete(mode === 'replace' ? `${path}.part` : path)
          return { kind: 'removed' }
        },
        commit: async () => {
          if (mode === 'replace') {
            const staged = files.get(`${path}.part`)
            if (staged !== undefined) files.set(path, staged)
            files.delete(`${path}.part`)
          }
          return { kind: 'done' }
        },
        close: () => {
          writes.closed += 1
        },
      }
    },
  }
  return { backend, files, reads, writes, produced }
}
