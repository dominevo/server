import { z } from 'zod'
import { type DbCollectionDeclaration, type LibraryDb, queryAll } from './db.js'
import { ProviderEpisodeSchema, ProviderMatchSchema } from './metadata.js'

export const MATCHES = 'media-library:matches'

export const MATCHES_DECLARATION: DbCollectionDeclaration = {
  collection: MATCHES,
  primaryKey: ['key'],
  columns: [
    { name: 'key', type: 'TEXT', notNull: true },
    { name: 'value', type: 'JSON', notNull: true },
    { name: 'fetchedAt', type: 'INTEGER', notNull: true },
  ],
}

/** A match that was found stays this long; an answered "nothing" and an episode list expire sooner. */
export const FOUND_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const ABSENT_TTL_MS = 3 * 24 * 60 * 60 * 1000

const EntrySchema = z.discriminatedUnion('found', [
  z.object({ found: z.literal(true), match: ProviderMatchSchema }),
  z.object({ found: z.literal(false) }),
])
const EpisodesSchema = z.object({ episodes: z.array(ProviderEpisodeSchema) })
const RowSchema = z.object({
  key: z.string(),
  value: z.unknown(),
  fetchedAt: z.number(),
})

export type MatchEntry = z.infer<typeof EntrySchema>
export type EpisodesEntry = z.infer<typeof EpisodesSchema>

/**
 * Answers the providers gave, kept so a rescan does not ask again about an unchanged item.
 * Read once at the start of a scan, written once at its end; a failed provider call is never stored.
 */
export class MatchCache {
  private readonly rows = new Map<string, { value: unknown; fetchedAt: number }>()
  private readonly dirty = new Set<string>()

  constructor(private readonly now: () => number) {}

  static async load(db: LibraryDb, now: () => number): Promise<MatchCache> {
    const cache = new MatchCache(now)
    for (const raw of await queryAll(db, MATCHES, 'key')) {
      const parsed = RowSchema.safeParse(raw)
      if (parsed.success) {
        cache.rows.set(parsed.data.key, {
          value: parsed.data.value,
          fetchedAt: parsed.data.fetchedAt,
        })
      }
    }
    return cache
  }

  private fresh(key: string, ttlMs: number): { readonly value: unknown } | null {
    const row = this.rows.get(key)
    return row !== undefined && this.now() - row.fetchedAt < ttlMs ? { value: row.value } : null
  }

  private put(key: string, value: unknown): void {
    this.rows.set(key, { value, fetchedAt: this.now() })
    this.dirty.add(key)
  }

  getMatch(key: string): MatchEntry | null {
    const known = this.fresh(key, FOUND_TTL_MS)
    if (known === null) return null
    const parsed = EntrySchema.safeParse(known.value)
    if (!parsed.success) return null
    return parsed.data.found || this.fresh(key, ABSENT_TTL_MS) !== null ? parsed.data : null
  }

  putMatch(key: string, entry: MatchEntry): void {
    this.put(key, entry)
  }

  getEpisodes(key: string): EpisodesEntry | null {
    const known = this.fresh(key, ABSENT_TTL_MS)
    if (known === null) return null
    const parsed = EpisodesSchema.safeParse(known.value)
    return parsed.success ? parsed.data : null
  }

  putEpisodes(key: string, entry: EpisodesEntry): void {
    this.put(key, entry)
  }

  /** How many answers are waiting to be written. */
  get pending(): number {
    return this.dirty.size
  }

  async flush(db: LibraryDb): Promise<void> {
    const writes = [...this.dirty].flatMap((key) => {
      const row = this.rows.get(key)
      return row === undefined ? [] : [{ key, value: row.value, fetchedAt: row.fetchedAt }]
    })
    this.dirty.clear()
    if (writes.length > 0) await db.upsertMany(MATCHES, ['key'], writes)
  }
}
