import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import type { AppAssetDigest } from '@dominevo/types'

const MAX_ENTRIES = 256
const MAX_READS = 2

/**
 * A file changed this recently is hashed but not remembered: a second write inside one tick of the
 * file system clock leaves ctime and size as they were, and the memo would never notice it.
 */
const SETTLED_AFTER_MS = 2_000

interface Remembered {
  readonly identity: string
  readonly digest: AppAssetDigest
}

export interface AssetDigestsOptions {
  readonly now?: () => number
  readonly maxEntries?: number
}

/**
 * Inode, ctime and size. Never mtime: unpacking an archive or copying a tree sets it to a date of
 * the author's choice, so a file replaced under the same package version can keep the old one.
 */
function identityOf(stat: fs.BigIntStats): string {
  return `${stat.ino}:${stat.ctimeNs}:${stat.size}`
}

/**
 * SHA-256 of served asset files, hashed by streaming and remembered while the file stays the same
 * (D1297). Callers that ask together share one read.
 */
export class AssetDigests {
  private readonly remembered = new Map<string, Remembered>()
  private readonly running = new Map<string, Promise<AppAssetDigest>>()
  private readonly now: () => number
  private readonly maxEntries: number

  constructor(options: AssetDigestsOptions = {}) {
    this.now = options.now ?? Date.now
    this.maxEntries = options.maxEntries ?? MAX_ENTRIES
  }

  /** Rejects when the file cannot be read, is empty, or changes under every read. */
  async digestOf(file: string): Promise<AppAssetDigest> {
    const identity = identityOf(await fs.promises.stat(file, { bigint: true }))
    const known = this.recall(file, identity)
    if (known !== null) return known
    const key = `${identity}:${file}`
    const shared = this.running.get(key)
    if (shared !== undefined) return shared
    const run = this.hash(file).finally(() => this.running.delete(key))
    this.running.set(key, run)
    return run
  }

  /** The digest already known for the file as it is now, or `null`. Reads no content. */
  async peek(file: string): Promise<AppAssetDigest | null> {
    return this.recall(file, identityOf(await fs.promises.stat(file, { bigint: true })))
  }

  private recall(file: string, identity: string): AppAssetDigest | null {
    const entry = this.remembered.get(file)
    if (entry === undefined || entry.identity !== identity) return null
    this.remembered.delete(file)
    this.remembered.set(file, entry)
    return entry.digest
  }

  private remember(file: string, entry: Remembered): void {
    this.remembered.delete(file)
    this.remembered.set(file, entry)
    for (const oldest of this.remembered.keys()) {
      if (this.remembered.size <= this.maxEntries) break
      this.remembered.delete(oldest)
    }
  }

  private async hash(file: string): Promise<AppAssetDigest> {
    for (let read = 0; read < MAX_READS; read += 1) {
      const digest = await this.hashOnce(file)
      if (digest !== null) return digest
    }
    throw new Error('changed while it was read')
  }

  /** `null` when the file changed under the read. */
  private async hashOnce(file: string): Promise<AppAssetDigest | null> {
    const handle = await fs.promises.open(file, 'r')
    try {
      const startedAt = this.now()
      const before = await handle.stat({ bigint: true })
      if (!before.isFile()) throw new Error('not a file')
      const hash = createHash('sha256')
      let bytes = 0
      for await (const chunk of handle.createReadStream({ autoClose: false })) {
        hash.update(chunk)
        bytes += chunk.length
      }
      const identity = identityOf(before)
      if (identityOf(await handle.stat({ bigint: true })) !== identity) return null
      if (bytes === 0) throw new Error('empty file')
      const digest: AppAssetDigest = { sha256: hash.digest('hex'), bytes }
      if (startedAt - Number(before.ctimeMs) >= SETTLED_AFTER_MS) {
        this.remember(file, { identity, digest })
      }
      return digest
    } finally {
      await handle.close()
    }
  }
}
