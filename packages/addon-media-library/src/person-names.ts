import { z } from 'zod'
import { type DbCollectionDeclaration, type LibraryDb, queryAll } from './db.js'

export const PERSON_NAMES = 'media-library:person-names'

export const PERSON_NAMES_DECLARATION: DbCollectionDeclaration = {
  collection: PERSON_NAMES,
  primaryKey: ['id'],
  columns: [
    { name: 'id', type: 'INTEGER', notNull: true },
    // The Latin form of the person's name; the empty string says "asked, TMDB knows none".
    { name: 'latin', type: 'TEXT', notNull: true },
  ],
}

// A single-column key comes back as the record id, a string.
const RowSchema = z.object({ id: z.coerce.number().int(), latin: z.string() })

/**
 * What is known about the Latin form of a person's name, kept for good so a person is asked about
 * once. A name is a string; `null` is an answered "no Latin form"; `undefined` is "never asked".
 */
export interface PersonNames {
  known(id: number): Promise<string | null | undefined>
  remember(entries: ReadonlyMap<number, string | null>): Promise<void>
}

/** The persisted store: read whole on first use, written through when an answer arrives. */
export function createPersonNames(db: LibraryDb): PersonNames {
  let loaded: Promise<Map<number, string | null>> | null = null
  const load = (): Promise<Map<number, string | null>> => {
    loaded ??= queryAll(db, PERSON_NAMES, 'id').then((rows) => {
      const map = new Map<number, string | null>()
      for (const raw of rows) {
        const row = RowSchema.safeParse(raw)
        if (row.success) map.set(row.data.id, row.data.latin === '' ? null : row.data.latin)
      }
      return map
    })
    // A read that failed is not remembered: the next call reads again.
    loaded.catch(() => {
      loaded = null
    })
    return loaded
  }
  return {
    known: async (id) => (await load()).get(id),
    remember: async (entries) => {
      if (entries.size === 0) return
      const map = await load()
      await db.upsertMany(
        PERSON_NAMES,
        ['id'],
        [...entries].map(([id, latin]) => ({ id, latin: latin ?? '' })),
      )
      // Memory follows the disk: a write that failed leaves the person to be asked again.
      for (const [id, latin] of entries) map.set(id, latin)
    },
  }
}
