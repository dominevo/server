import type { IScopedLogger } from '@dominevo/types'
import { type LibraryDb, queryAll } from './db.js'
import { HeldRead } from './held-read.js'
import { BLOCKS, storedBlockOf } from './rows.js'

/** Something is hidden from this person and the row does not say what. */
const UNREADABLE_BLOCKS = 'unreadable'

interface Hidden {
  readonly fromEverybody: ReadonlySet<string>
  /** By person, with what is hidden from everybody in each. */
  readonly byUser: ReadonlyMap<string, ReadonlySet<string> | typeof UNREADABLE_BLOCKS>
}

export class BlocksUnreadableError extends Error {
  readonly code = 'blocks-unreadable'
  constructor(userId: string) {
    super(`blocks-unreadable: a title hidden from ${userId} cannot be read`)
    this.name = 'BlocksUnreadableError'
  }
}

/** The longest a choice of an administrator that this process did not see written goes unnoticed. */
export const ACCESS_MAX_AGE_MS = 30_000

/**
 * What each person may not see, held in memory: a player asks for the bytes of one film hundreds of
 * times, and the store is another process. Read whole (an admin writes these rows by hand, so they
 * are few) and read again once the collection was written, which `db.versions` counts for every
 * writer. A read that fails throws: "could not be read" is never "nothing hidden". So does a row that
 * does not say which title it hides, for its person alone. One that does not say from whom hides its
 * title from everybody, administrators too: they repair it by hiding the title anew (`setItemBlocks`).
 */
export class BlockSet {
  private readonly hidden: HeldRead<Hidden>

  constructor(
    private readonly db: LibraryDb,
    private readonly logger: IScopedLogger,
    now: () => number,
  ) {
    this.hidden = new HeldRead({
      version: () => db.versions.of(BLOCKS),
      read: () => this.read(),
      now,
      maxAgeMs: ACCESS_MAX_AGE_MS,
    })
  }

  /** The ids of the top-level items hidden from `userId`. Throws when they cannot be read. */
  async of(userId: string): Promise<ReadonlySet<string>> {
    const { byUser, fromEverybody } = await this.hidden.current()
    const hidden = byUser.get(userId) ?? fromEverybody
    if (hidden === UNREADABLE_BLOCKS) throw new BlocksUnreadableError(userId)
    return hidden
  }

  private async read(): Promise<Hidden> {
    const named = new Map<string, Set<string>>()
    const fromEverybody = new Set<string>()
    const unreadable = new Set<string>()
    for (const row of await queryAll(this.db, BLOCKS, 'itemId')) {
      const { userId, itemId } = storedBlockOf(row)
      if (userId !== null && itemId !== null) {
        const ofUser = named.get(userId) ?? new Set<string>()
        ofUser.add(itemId)
        named.set(userId, ofUser)
      } else if (itemId !== null) {
        fromEverybody.add(itemId)
        this.logger.error(
          'a title is hidden from everybody: its stored row does not say from whom. Choose again who may not see it',
          { tags: { itemId } },
        )
      } else if (userId !== null) {
        unreadable.add(userId)
        this.logger.error(
          'a person is refused the library: a stored row does not say which title is hidden from them. Save their age limit to remove it',
          { meta: { userId } },
        )
      } else {
        this.logger.error('a hidden-title row names neither a person nor a title: it hides nothing')
      }
    }
    const byUser = new Map<string, ReadonlySet<string> | typeof UNREADABLE_BLOCKS>()
    for (const [userId, items] of named) byUser.set(userId, new Set([...items, ...fromEverybody]))
    for (const userId of unreadable) byUser.set(userId, UNREADABLE_BLOCKS)
    return { fromEverybody, byUser }
  }
}
