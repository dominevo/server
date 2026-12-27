/**
 * What the metadata source says of a movie, whether the library holds it or not: its rating, by which an
 * age limit judges a title with no file, its dates and the collection it belongs to.
 */
import type { IScopedLogger } from '@dominevo/types'
import { parseRows, queryAllIn, type LibraryDb } from './db.js'
import type { MovieDates } from './metadata.js'
import { MOVIE_FACTS, MovieFactsRowSchema, type MovieFactsRow } from './rows.js'

const DAY_MS = 86_400_000
/** Asked again after this long while its dates may still come or move. */
const OPEN_FACTS_MS = DAY_MS
/** And after this long once it is out. */
const SETTLED_FACTS_MS = 30 * DAY_MS

export type MovieFactsById = ReadonlyMap<number, MovieFactsRow>

export class MovieFactsStore {
  constructor(
    private readonly db: LibraryDb,
    private readonly logger: IScopedLogger,
  ) {}

  /** What is kept of these movies; one that was never read is not in the answer. */
  async of(tmdbIds: Iterable<number>): Promise<MovieFactsById> {
    const rows = parseRows(
      MovieFactsRowSchema,
      await queryAllIn(this.db, MOVIE_FACTS, 'id', 'id', [...tmdbIds].map(String)),
      (message) => this.logger.warn(`dropped an unreadable ${MOVIE_FACTS} row: ${message}`),
    )
    return new Map(rows.map((row) => [row.tmdbId, row]))
  }

  /** Keeps an answer; one of a provider that says only the dates is not kept. */
  async keep(tmdbId: number, dates: MovieDates, at: number): Promise<void> {
    const { facts, homeDate, cinemaDate } = dates
    if (facts === undefined) return
    const row: MovieFactsRow = {
      tmdbId,
      certification: facts.certification,
      certificationCountry: facts.certificationCountry,
      collectionId: facts.collection?.id ?? null,
      collectionName: facts.collection?.name ?? null,
      homeDate,
      cinemaDate,
      checkedAt: at,
    }
    await this.db.upsertMany(MOVIE_FACTS, ['id'], [{ id: String(tmdbId), ...row }])
  }
}

/** Whether these facts are old enough to be asked for again. */
export function areFactsStale({ checkedAt, homeDate }: MovieFactsRow, now: number): boolean {
  const isSettled = homeDate !== null && Date.parse(homeDate) <= checkedAt
  return now - checkedAt >= (isSettled ? SETTLED_FACTS_MS : OPEN_FACTS_MS)
}
