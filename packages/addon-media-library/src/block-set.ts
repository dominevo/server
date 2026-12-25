import { type LibraryDb, parseRows, queryAll } from './db.js'
import { HeldRead } from './held-read.js'
import { BLOCKS, BlockRowSchema } from './rows.js'

type HiddenByUser = ReadonlyMap<string, ReadonlySet<string>>

const NOTHING: ReadonlySet<string> = new Set()

/** The longest a choice of an administrator that this process did not see written goes unnoticed. */
export const ACCESS_MAX_AGE_MS = 30_000

/**
 * What each person may not see, held in memory: a player asks for the bytes of one film hundreds of
 * times, and the store is another process. Read whole (an admin writes these rows by hand, so they
 * are few) and read again once the collection was written, which `db.versions` counts for every
 * writer. A read that fails throws: "could not be read" is never "nothing hidden".
 */
export class BlockSet {
  private readonly hidden: HeldRead<HiddenByUser>

  constructor(
    private readonly db: LibraryDb,
    private readonly onInvalid: (message: string) => void,
    now: () => number,
  ) {
    this.hidden = new HeldRead({
      version: () => db.versions.of(BLOCKS),
      read: () => this.read(),
      now,
      maxAgeMs: ACCESS_MAX_AGE_MS,
    })
  }

  /** The ids of the top-level items hidden from `userId`. */
  async of(userId: string): Promise<ReadonlySet<string>> {
    return (await this.hidden.current()).get(userId) ?? NOTHING
  }

  private async read(): Promise<HiddenByUser> {
    const rows = parseRows(
      BlockRowSchema,
      await queryAll(this.db, BLOCKS, 'itemId'),
      this.onInvalid,
    )
    const hidden = new Map<string, Set<string>>()
    for (const row of rows) {
      const ofUser = hidden.get(row.userId) ?? new Set<string>()
      ofUser.add(row.itemId)
      hidden.set(row.userId, ofUser)
    }
    return hidden
  }
}
