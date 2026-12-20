/**
 * A byte cache on disk bounded by TOTAL SIZE and by AGE (planning#1383): one `<key>.bin` body and
 * one `<key>.json` sidecar (`contentType`, `expiresAt`, `size`) per entry under one directory.
 * The index is rebuilt from the sidecars at start, so a restart keeps the cache. A write that
 * takes the total over the cap evicts the least recently used entries until it fits; an entry
 * past its `expiresAt` is a miss and is removed when met. Keys are `[A-Za-z0-9_-]` only, so a key
 * can never walk out of the directory.
 */
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

const KEY = /^[A-Za-z0-9_-]{1,128}$/

const SidecarSchema = z.object({
  contentType: z.string(),
  expiresAt: z.number(),
  size: z.number().int().nonnegative(),
})

export interface CachedBytes {
  readonly bytes: Buffer
  readonly contentType: string
  readonly expiresAt: number
}

interface IndexEntry {
  readonly size: number
  readonly expiresAt: number
  /** Monotonic touch counter: the smallest is the least recently used. */
  touched: number
}

export interface BoundedDiskCacheOptions {
  readonly dir: string
  readonly maxBytes: number
  readonly now: () => number
}

export class BoundedDiskCache {
  private readonly index = new Map<string, IndexEntry>()
  private totalBytes = 0
  private touchCounter = 0
  private ready: Promise<void> | null = null

  constructor(private readonly options: BoundedDiskCacheOptions) {}

  /** Bytes currently kept (for a spec and for the log line of an eviction pass). */
  get size(): number {
    return this.totalBytes
  }

  private load(): Promise<void> {
    this.ready ??= (async () => {
      await mkdir(this.options.dir, { recursive: true })
      for (const name of await readdir(this.options.dir)) {
        if (!name.endsWith('.json')) continue
        const key = name.slice(0, -'.json'.length)
        if (!KEY.test(key)) continue
        try {
          const meta = SidecarSchema.parse(
            JSON.parse(await readFile(join(this.options.dir, name), 'utf8')),
          )
          this.index.set(key, {
            size: meta.size,
            expiresAt: meta.expiresAt,
            touched: this.touchCounter++,
          })
          this.totalBytes += meta.size
        } catch {
          // A sidecar that cannot be read is an entry that does not exist.
          await this.remove(key)
        }
      }
    })()
    return this.ready
  }

  private async remove(key: string): Promise<void> {
    const known = this.index.get(key)
    if (known !== undefined) this.totalBytes -= known.size
    this.index.delete(key)
    await Promise.all([
      rm(join(this.options.dir, `${key}.bin`), { force: true }),
      rm(join(this.options.dir, `${key}.json`), { force: true }),
    ])
  }

  async get(key: string): Promise<CachedBytes | null> {
    if (!KEY.test(key)) return null
    await this.load()
    const entry = this.index.get(key)
    if (entry === undefined) return null
    if (entry.expiresAt <= this.options.now()) {
      await this.remove(key)
      return null
    }
    try {
      const bytes = await readFile(join(this.options.dir, `${key}.bin`))
      const meta = SidecarSchema.parse(
        JSON.parse(await readFile(join(this.options.dir, `${key}.json`), 'utf8')),
      )
      entry.touched = this.touchCounter++
      return { bytes, contentType: meta.contentType, expiresAt: entry.expiresAt }
    } catch {
      await this.remove(key)
      return null
    }
  }

  async put(key: string, body: Buffer, contentType: string, ttlMs: number): Promise<void> {
    if (!KEY.test(key) || body.length > this.options.maxBytes) return
    await this.load()
    if (this.index.has(key)) await this.remove(key)
    const expiresAt = this.options.now() + ttlMs
    await writeFile(join(this.options.dir, `${key}.bin`), body)
    await writeFile(
      join(this.options.dir, `${key}.json`),
      JSON.stringify({ contentType, expiresAt, size: body.length }),
    )
    this.index.set(key, { size: body.length, expiresAt, touched: this.touchCounter++ })
    this.totalBytes += body.length
    await this.evict(key)
  }

  /** Drop expired entries first, then the least recently used, until the total fits. */
  private async evict(keep: string): Promise<void> {
    const now = this.options.now()
    for (const [key, entry] of [...this.index]) {
      if (key !== keep && entry.expiresAt <= now) await this.remove(key)
    }
    while (this.totalBytes > this.options.maxBytes) {
      let oldest: string | null = null
      let oldestTouch = Infinity
      for (const [key, entry] of this.index) {
        if (key !== keep && entry.touched < oldestTouch) {
          oldest = key
          oldestTouch = entry.touched
        }
      }
      if (oldest === null) return
      await this.remove(oldest)
    }
  }
}
