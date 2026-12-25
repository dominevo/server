import { type LibraryDb, parseRows, queryAll } from './db.js'
import { BLOCKS, BlockRowSchema } from './rows.js'

type HiddenByUser = ReadonlyMap<string, ReadonlySet<string>>

const NOTHING: ReadonlySet<string> = new Set()

/**
 * What each person may not see, held in memory: a player asks for the bytes of one film hundreds of
 * times, and the store is another process. Read whole (an admin writes these rows by hand, so they
 * are few) and read again once the collection was written, which `db.versions` counts for every
 * writer. A read that fails throws and is not kept: "could not be read" is never "nothing hidden".
 */
export class BlockSet {
  private held: { readonly version: number; readonly hidden: HiddenByUser } | null = null
  private reading: { readonly version: number; readonly hidden: Promise<HiddenByUser> } | null =
    null

  constructor(
    private readonly db: LibraryDb,
    private readonly onInvalid: (message: string) => void,
  ) {}

  /** The ids of the top-level items hidden from `userId`. */
  async of(userId: string): Promise<ReadonlySet<string>> {
    return (await this.current()).get(userId) ?? NOTHING
  }

  private async current(): Promise<HiddenByUser> {
    const version = this.db.versions.of(BLOCKS)
    if (this.held?.version === version) return this.held.hidden
    if (this.reading?.version === version) return this.reading.hidden
    const reading = { version, hidden: this.read() }
    this.reading = reading
    try {
      const hidden = await reading.hidden
      // Written while it was read: it serves this caller and is not kept.
      if (this.db.versions.of(BLOCKS) === version) this.held = { version, hidden }
      return hidden
    } finally {
      if (this.reading === reading) this.reading = null
    }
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
