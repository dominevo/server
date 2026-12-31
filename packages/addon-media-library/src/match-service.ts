/**
 * What a film or a series is matched to, and a person's correction of it. The choice is stored by item
 * id; the item keeps its id, so progress, the watchlist and the rest of its rows stay.
 */
import type {
  CapCaller,
  IMediaLibraryProvider,
  MediaMatch,
  MediaMatchCandidate,
  MediaMatchChange,
} from '@dominevo/types'
import type { AuditWriter } from './audit-ledger.js'
import { baseNameOf, blankRows, nameOfFiles } from './chosen-items.js'
import { chosenRemoval, chosenWrite, loadChosen } from './chosen-store.js'
import {
  MOVIE_LOOKUP_LIMIT,
  MovieSearchAnswerSchema,
  SeriesSearchAnswerSchema,
  type FollowService,
} from './follow-service.js'
import type { LibraryStore } from './library-store.js'
import type { MetadataProvider } from './metadata.js'
import { type RefreshDeps, refreshMatch, sourceSaysNow } from './match-refresh.js'
import { ITEMS, type ItemRow, type SourceSays } from './rows.js'
import { type TmdbClient, tmdbImage, tmdbYearOf } from './tmdb.js'
import { maySee } from './visibility.js'

export type MatchErrorCode =
  | 'unknown-item'
  | 'not-a-film-or-series'
  | 'tmdb-not-configured'
  | 'tmdb-not-found'
  | 'tmdb-unavailable'

/** A refusal with a code-prefixed message, like the other cap errors of this addon. */
export class MatchError extends Error {
  constructor(
    readonly code: MatchErrorCode,
    detail: string,
  ) {
    super(`${code}: ${detail}`)
    this.name = 'MatchError'
  }
}

export interface MatchDeps extends RefreshDeps {
  readonly store: LibraryStore
  readonly follows: Pick<FollowService, 'followsTitle' | 'seenHits'>
  /** The TMDB provider, `null` while no token is configured. */
  readonly tmdb: () => Promise<MetadataProvider | null>
  /** The paced TMDB caller for title searches, `null` while no token is configured. */
  readonly tmdbClient: () => Promise<TmdbClient | null>
  readonly audit: AuditWriter
}

interface Matchable {
  readonly row: ItemRow
  readonly kind: 'movie' | 'series'
}

interface SearchHit {
  readonly id: number
  readonly title: string
  readonly year: number | null
  readonly overview: string | null
  readonly poster: string | null
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export class MatchService {
  constructor(private readonly deps: MatchDeps) {}

  async getMatch(itemId: string, userId: string): Promise<MediaMatch> {
    const { row } = await this.matchable(itemId, userId)
    return this.matchOf(row)
  }

  async candidates(
    input: { readonly itemId: string; readonly term?: string; readonly year?: number },
    userId: string,
  ): Promise<MediaMatchCandidate[]> {
    const { row, kind } = await this.matchable(input.itemId, userId)
    const client = await this.deps.tmdbClient()
    if (client === null) throw new MatchError('tmdb-not-configured', 'set the TMDB token first')
    const term = input.term ?? (await this.fileTitle(row, kind))
    const hits = await this.search(client, kind, term, input.year)
    const sees = await this.deps.store.titleRuleFor(userId)
    const seen = await this.deps.follows.seenHits(kind, hits, sees)
    return seen.slice(0, MOVIE_LOOKUP_LIMIT).map((hit) => ({
      tmdbId: hit.id,
      title: hit.title,
      year: hit.year,
      overview: hit.overview,
      posterUrl: hit.poster,
      current: hit.id === row.tmdbId,
    }))
  }

  async setMatch(
    input: { readonly itemId: string; readonly tmdbId: number | null },
    caller: CapCaller,
  ): Promise<MediaMatchChange> {
    const { itemId, tmdbId } = input
    const ticket = this.deps.gate.ticket()
    const { row, kind } = await this.matchable(itemId, caller.userId)
    const answered = tmdbId === null || (await this.verify(itemId, kind, tmdbId))
    const said = tmdbId === null ? null : (row.sourceSays ?? (await this.saidNow(row)))
    const stored = await this.storeChoice(itemId, kind, tmdbId, caller.userId, ticket, said)
    let applied = false
    if (stored !== null && answered) {
      try {
        applied = await refreshMatch(this.deps, { ...stored, tmdbId, ticket })
      } catch (error) {
        this.deps.scan.logger.warn('match not read: the next scan completes it', {
          tags: { itemId },
          meta: { error: messageOf(error) },
        })
      }
    }
    const now = await this.matchOf((await this.matchable(itemId, null)).row)
    const old = (stored?.item ?? row).tmdbId
    const followedAsOther =
      stored !== null &&
      old !== null &&
      old !== now.tmdbId &&
      (await this.deps.follows.followsTitle(kind, old))
    await this.deps.audit.record({
      action: 'set-match',
      actorUserId: caller.userId,
      subject: { kind, id: itemId, label: row.title },
      outcome: stored === null ? 'skipped' : 'ok',
      ...(stored === null ? { reason: 'superseded' } : {}),
      detail: { oldTmdbId: old ?? 'none', tmdbId: tmdbId ?? 'automatic' },
    })
    return { status: applied ? 'applied' : 'pending', match: now, followedAsOther }
  }

  /** `false` when TMDB does not answer; refused when it answers that there is no such title. */
  private async verify(itemId: string, kind: 'movie' | 'series', tmdbId: number): Promise<boolean> {
    const tmdb = await this.deps.tmdb()
    if (tmdb?.lookup === undefined)
      throw new MatchError('tmdb-not-configured', 'set the TMDB token first')
    try {
      const found = await tmdb.lookup(kind, { tmdbId, tvdbId: null, imdbId: null })
      if (found !== null) return true
    } catch (error) {
      this.deps.scan.logger.warn('TMDB did not answer: the choice is stored and read later', {
        tags: { itemId },
        meta: { error: messageOf(error) },
      })
      return false
    }
    throw new MatchError('tmdb-not-found', `TMDB knows no ${kind} ${tmdbId}`)
  }

  /**
   * Stores the choice and takes away, in the same transaction, everything the old title said.
   * `null` when a choice asked later is already stored.
   */
  private storeChoice(
    id: string,
    kind: 'movie' | 'series',
    tmdbId: number | null,
    userId: string,
    ticket: number,
    said: SourceSays | null,
  ): Promise<{ readonly item: ItemRow; readonly episodes: readonly ItemRow[] } | null> {
    const { gate, store, scan } = this.deps
    return gate.exclusive(async () => {
      if (gate.choiceAfter(id, ticket)) return null
      const [item] = await store.queryItems({ where: { id }, limit: 1 })
      if (item === undefined) throw new MatchError('unknown-item', `no item ${id}`)
      const episodes = await store.queryAllItems({ where: { parentId: id } })
      const at = scan.now()
      const rows = blankRows(item, episodes, tmdbId, at)
      await scan.db.transact([
        tmdbId === null
          ? chosenRemoval(id)
          : chosenWrite({
              itemId: id,
              kind,
              tmdbId,
              chosenBy: userId,
              chosenAt: at,
              sourceSays: item.sourceSays ?? said,
              goneAt: null,
            }),
        { op: 'upsertMany', collection: ITEMS, conflict: ['id'], rows },
      ])
      gate.noteChoice(
        id,
        ticket,
        rows.map((row) => row.id),
      )
      const [blank, ...blankEpisodes] = rows
      // `item` keeps the old id of the match, which the answer compares with.
      return blank === undefined ? null : { item, episodes: blankEpisodes }
    })
  }

  /** `userId` `null`: whoever asked was already checked, and the item may be unrated by now. */
  private async matchable(itemId: string, userId: string | null): Promise<Matchable> {
    const row =
      userId === null
        ? (await this.deps.store.queryItems({ where: { id: itemId }, limit: 1 }))[0]
        : ((await this.deps.store.itemRow(userId, itemId)) ??
          (await this.pendingRow(userId, itemId)))
    if (row === undefined) throw new MatchError('unknown-item', `no item ${itemId}`)
    if (row.kind !== 'movie' && row.kind !== 'series') {
      const what =
        row.kind === 'episode' ? 'an episode, which follows its series' : `an ${row.kind}`
      throw new MatchError('not-a-film-or-series', `${itemId} is ${what}`)
    }
    return { row, kind: row.kind }
  }

  /**
   * A title whose chosen match is not read yet has no age, so a person with a limit does not see it.
   * For the three match methods only, an administrator still does, to read or undo the choice.
   * What was hidden from them by hand stays hidden.
   */
  private async pendingRow(userId: string, itemId: string): Promise<ItemRow | undefined> {
    const [row] = await this.deps.store.queryItems({ where: { id: itemId }, limit: 1 })
    if (row === undefined || (row.details ?? null) !== null) return undefined
    const chosen = await loadChosen(this.deps.scan.db, (message) =>
      this.deps.scan.logger.warn(`dropped an unreadable choice: ${message}`),
    )
    if (!chosen.has(itemId)) return undefined
    const rule = await this.deps.store.ruleFor(userId)
    const judged = { id: row.id, parentId: row.parentId, age: null }
    return maySee({ ...rule, maxAge: null }, judged) ? row : undefined
  }

  private async saidNow(row: ItemRow): Promise<SourceSays | null> {
    const episodes = await this.deps.store.queryAllItems({ where: { parentId: row.id } })
    return sourceSaysNow(this.deps, row, episodes)
  }

  private async matchOf(row: ItemRow): Promise<MediaMatch> {
    const chosen = await loadChosen(this.deps.scan.db, (message) =>
      this.deps.scan.logger.warn(`dropped an unreadable choice: ${message}`),
    )
    // A row no scan has written since the source was kept: its source says where it can have come from.
    const unrecorded = row.sourceId.startsWith('arr-') ? 'library-manager' : 'title'
    return {
      tmdbId: row.tmdbId,
      title: row.title,
      year: row.year,
      source: chosen.has(row.id)
        ? 'chosen'
        : row.tmdbId === null
          ? 'none'
          : (row.matchSource ?? unrecorded),
      fileName: await this.fileName(row),
    }
  }

  private async filesOf(row: ItemRow, kind: 'movie' | 'series'): Promise<string[]> {
    const rows =
      kind === 'movie'
        ? [row]
        : await this.deps.store.queryAllItems({ where: { parentId: row.id } })
    return rows.flatMap((entry) => (entry.filePath === null ? [] : [entry.filePath]))
  }

  /** The name the item's own files give; its title when it has none. */
  private async fileTitle(row: ItemRow, kind: 'movie' | 'series'): Promise<string> {
    return nameOfFiles(kind, await this.filesOf(row, kind))?.title ?? row.title
  }

  private async fileName(row: ItemRow): Promise<string | null> {
    const kind = row.kind === 'series' ? 'series' : 'movie'
    return baseNameOf(kind, await this.filesOf(row, kind))
  }

  private async search(
    client: TmdbClient,
    kind: 'movie' | 'series',
    term: string,
    year: number | undefined,
  ): Promise<SearchHit[]> {
    const query = { query: term, include_adult: 'false' }
    try {
      if (kind === 'movie') {
        const answer = MovieSearchAnswerSchema.parse(
          await client.call('/search/movie', {
            ...query,
            ...(year === undefined ? {} : { year: String(year) }),
          }),
        )
        return answer.results.map((hit) => ({
          id: hit.id,
          title: hit.title ?? '',
          year: tmdbYearOf(hit.release_date),
          overview: hit.overview?.trim() || null,
          poster: tmdbImage('w185', hit.poster_path),
        }))
      }
      const answer = SeriesSearchAnswerSchema.parse(
        await client.call('/search/tv', {
          ...query,
          ...(year === undefined ? {} : { first_air_date_year: String(year) }),
        }),
      )
      return answer.results.map((hit) => ({
        id: hit.id,
        title: hit.name ?? '',
        year: tmdbYearOf(hit.first_air_date),
        overview: hit.overview?.trim() || null,
        poster: tmdbImage('w185', hit.poster_path),
      }))
    } catch (error) {
      this.deps.scan.logger.warn('match search failed', { meta: { error: messageOf(error) } })
      throw new MatchError('tmdb-unavailable', 'TMDB did not answer the search')
    }
  }
}

/** The three methods of the capability, for the person of the session. */
export function createMatchProvider(
  service: MatchService,
): Pick<IMediaLibraryProvider, 'getMatch' | 'listMatchCandidates' | 'setMatch'> {
  return {
    getMatch: ({ itemId, caller }) => service.getMatch(itemId, caller.userId),
    listMatchCandidates: ({ caller, ...input }) => service.candidates(input, caller.userId),
    setMatch: ({ caller, ...input }) => service.setMatch(input, caller),
  }
}
