/**
 * What was read from the API, kept so the same search or channel is not paid twice. Each kind has
 * its own freshness; nothing is kept past 30 days (Developer Policies III.E.4: stored API data is
 * refreshed or deleted after 30 calendar days).
 */
import type { z } from 'zod'
import type { LibraryDb } from '../db.js'
import { CacheRowSchema, YT_CACHE } from './rows.js'

export const API_DATA_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

export interface CacheHit<T> {
  readonly value: T
  readonly fetchedAt: number
}

export class YoutubeCache {
  constructor(
    private readonly db: LibraryDb,
    private readonly now: () => number,
    private readonly onInvalid: (message: string) => void,
  ) {}

  /** What is kept under `key` and not older than `maxAgeMs` (never older than 30 days). */
  async get<S extends z.ZodType>(
    key: string,
    schema: S,
    maxAgeMs: number,
  ): Promise<CacheHit<z.infer<S>> | null> {
    const [stored] = await this.db.query(YT_CACHE, { where: { cacheKey: key }, limit: 1 })
    if (stored === undefined) return null
    const row = CacheRowSchema.safeParse(stored)
    if (!row.success) {
      this.onInvalid(row.error.message)
      return null
    }
    if (this.now() - row.data.fetchedAt > Math.min(maxAgeMs, API_DATA_MAX_AGE_MS)) return null
    const body = schema.safeParse(row.data.body)
    if (!body.success) {
      this.onInvalid(body.error.message)
      return null
    }
    return { value: body.data, fetchedAt: row.data.fetchedAt }
  }

  async put(key: string, body: unknown): Promise<void> {
    await this.db.upsertMany(
      YT_CACHE,
      ['cacheKey'],
      [{ cacheKey: key, body, fetchedAt: this.now() }],
    )
  }

  async remove(keys: readonly string[]): Promise<void> {
    if (keys.length > 0) await this.db.deleteWhere(YT_CACHE, { whereIn: { cacheKey: [...keys] } })
  }

  /** Delete what is older than 30 days. Answers how many rows went. */
  async sweep(): Promise<number> {
    const cutoff = this.now() - API_DATA_MAX_AGE_MS
    let removed = 0
    for (;;) {
      const old = await this.db.query(
        YT_CACHE,
        { whereBetween: { fetchedAt: [0, cutoff] }, limit: 500 },
        ['cacheKey'],
      )
      const keys = old.map((row) => row['cacheKey']).filter((key) => typeof key === 'string')
      if (keys.length === 0) return removed
      const gone = await this.db.deleteWhere(YT_CACHE, { whereIn: { cacheKey: keys } })
      removed += gone
      if (gone === 0) return removed
    }
  }
}
