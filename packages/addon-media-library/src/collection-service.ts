/**
 * TMDB collections: the movies of one series of sequels, read for one person, and followed by the
 * household. A followed collection makes ordinary follows of its movies, so everything that knows a
 * followed movie knows these too; what is kept here is which ones it made, and what TMDB last listed.
 */
import type {
  CapCaller,
  IScopedLogger,
  MediaCollection,
  MediaCollectionFollowed,
  MediaCollectionHit,
  MediaMovieCollection,
} from '@dominevo/types'
import { LaneQueue, type BacklogGate } from './analysis-lanes.js'
import type { AuditWriter } from './audit-ledger.js'
import { dayOf } from './calendar-day.js'
import { changeOf } from './collection-changes.js'
import { headWrite, partsWrite, removalWrites } from './collection-store.js'
import {
  type CollectionHead,
  type CollectionReads,
  type CollectionViewer,
  collectionView,
  countsOf,
  isLimitedBy,
  type ListedPart,
} from './collection-view.js'
import {
  FOLLOW_REFRESH_MS,
  FOLLOW_SWEEP_MS,
  FollowError,
  type FollowService,
  type HeldTitle,
  matchOf,
  type MovieFollows,
  movieFollowId,
  type NewMovieFollow,
  type SeesTitle,
  type TitleRef,
} from './follow-service.js'
import type { MetadataProvider, ProviderCollection } from './metadata.js'
import { areFactsStale } from './movie-facts.js'
import type { CollectionPartRow, CollectionRow } from './rows.js'
import { tmdbYearOf } from './tmdb.js'

/** A collection nobody follows is read again after this long. */
export const PREVIEW_MS = 6 * 60 * 60 * 1000
const PREVIEWS_MAX = 200
/** The most collections a search answers: each one is one more question. */
export const COLLECTION_SEARCH_LIMIT = 10
const FACTS_AT_ONCE = 4
/** A movie TMDB does not have is asked for again after this long. */
const ABSENT_MS = 24 * 60 * 60 * 1000
const ABSENT_MAX = 1_000

export interface CollectionDeps {
  readonly follows: FollowService
  /** The household's TMDB, `null` while no token is configured. */
  readonly tmdb: () => Promise<MetadataProvider | null>
  readonly seesOf: (userId: string) => Promise<SeesTitle>
  /** The library items a person has watched. */
  readonly watchedBy: (userId: string) => Promise<ReadonlySet<string>>
  readonly logger: IScopedLogger
  readonly now: () => number
  /** The daily read is backlog work and waits for it. */
  readonly gate?: BacklogGate
  readonly audit?: AuditWriter
}

/** A movie that joined a followed collection, is followed because of it and has no file. */
export interface JoinedMovie {
  readonly title: TitleRef
  readonly name: string
  readonly addedAt: number
  /** False: TMDB was not read for it yet, so no date is not "without a date". */
  readonly isRead: boolean
  readonly homeDate: string | null
  readonly cinemaDate: string | null
  readonly held: HeldTitle
}

export interface JoinedMovies {
  readonly collectionId: number
  readonly name: string
  readonly movies: readonly JoinedMovie[]
}

interface NewParts {
  readonly rows: readonly CollectionPartRow[]
  readonly toFollow: readonly ListedPart[]
}

interface Preview {
  readonly answer: ProviderCollection
  readonly at: number
}

const refOf = (tmdbId: number): TitleRef => ({
  kind: 'movie',
  tmdbId,
  followId: movieFollowId(tmdbId),
})

const newFollowOf = ({ tmdbId, title, releaseDate, posterUrl }: ListedPart): NewMovieFollow => ({
  tmdbId,
  title,
  year: tmdbYearOf(releaseDate),
  posterUrl,
})

const listedOf = ({ parts }: ProviderCollection): readonly ListedPart[] =>
  parts.map(({ tmdbId, title, releaseDate, poster }) => ({
    tmdbId,
    title,
    releaseDate,
    posterUrl: poster,
  }))

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export class CollectionService {
  private timer: NodeJS.Timeout | null = null
  private readonly lanes: LaneQueue<number>
  private readonly previews = new Map<number, Preview>()
  private readonly asking = new Map<number, Promise<ProviderCollection | null>>()
  /** The movies TMDB said it does not have, and when. */
  private readonly absent = new Map<number, number>()
  /** The collections whose failure was said. */
  private readonly notRead = new Set<number>()

  constructor(private readonly deps: CollectionDeps) {
    this.lanes = new LaneQueue<number>({
      keyOf: String,
      run: (collectionId) => this.refreshNow(collectionId),
      onError: (collectionId, error) =>
        deps.logger.warn('collection refresh crashed: what is held is kept', {
          tags: { collectionId },
          meta: { error: String(error) },
        }),
      gate: deps.gate,
      logger: deps.logger,
    })
  }

  private get store(): FollowService['collections'] {
    return this.deps.follows.collections
  }

  // ── the daily read ───────────────────────────────────────────────────

  start(): void {
    this.stop()
    this.timer = setInterval(() => void this.sweepSafely(), FOLLOW_SWEEP_MS)
    this.timer.unref()
    void this.sweepSafely()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  dispose(): void {
    this.stop()
    this.lanes.dispose()
  }

  settled(): Promise<void> {
    return this.lanes.settled()
  }

  /**
   * Queues every followed collection whose last answer is a day old, so one that does not answer is asked
   * at every look; and one whose last answer has to be confirmed.
   */
  async sweep(): Promise<void> {
    const now = this.deps.now()
    const rows = await this.store.all()
    const due = rows.filter(
      ({ checkedAt, pending, goneAt }) =>
        pending !== null || now - (goneAt ?? checkedAt) >= FOLLOW_REFRESH_MS,
    )
    for (const { collectionId } of due) this.lanes.add(collectionId, 'backlog')
    void this.deps.audit?.record({
      action: 'collection-sweep',
      outcome: 'ok',
      detail: { followed: rows.length, queued: due.length },
    })
  }

  private async sweepSafely(): Promise<void> {
    try {
      await this.sweep()
    } catch (error) {
      void this.deps.audit?.record({
        action: 'collection-sweep',
        outcome: 'failed',
        reason: messageOf(error),
      })
      this.deps.logger.warn('followed-collection sweep failed: tried again next hour', {
        meta: { error: String(error) },
      })
    }
  }

  /** Reads one followed collection. No answer, or one without movies, changes nothing that is held. */
  private async refreshNow(collectionId: number): Promise<void> {
    let answer: ProviderCollection | null
    try {
      answer = await this.ask(collectionId)
    } catch (error) {
      await this.failed(collectionId, messageOf(error))
      return
    }
    this.notRead.delete(collectionId)
    // Before anything is written: a movie that is followed with its dates is in the calendar at once.
    if (answer !== null) await this.readFacts(answer.parts.map(({ tmdbId }) => tmdbId))
    await this.deps.follows.exclusive(async (movies) => {
      const row = await this.store.get(collectionId)
      if (row === undefined) return
      const parts = await this.store.parts({ collectionId })
      const at = this.deps.now()
      const change = changeOf(row, parts, answer, at)
      const added = answer === null ? [] : listedOf({ ...answer, parts: change.added })
      const { rows, toFollow } = await this.newParts(collectionId, added, movies, at)
      const owned = new Set(
        change.parts.flatMap(({ tmdbId, state }, index) =>
          state === 'own' && parts[index]?.state === 'auto' ? [tmdbId] : [],
        ),
      )
      const elsewhere = (await this.store.parts()).filter(
        (part) => part.collectionId !== collectionId && owned.has(part.tmdbId),
      )
      await movies.add(toFollow.map(newFollowOf), [
        partsWrite(elsewhere.map((part) => ({ ...part, state: 'own' }))),
        partsWrite([...change.parts, ...rows]),
        headWrite(change.row),
      ])
      this.sayChange(row, parts, change, rows.length)
    })
  }

  private sayChange(
    row: CollectionRow,
    before: readonly CollectionPartRow[],
    change: ReturnType<typeof changeOf>,
    joined: number,
  ): void {
    const { collectionId } = row
    const left = change.parts.filter(
      ({ leftAt }, index) => leftAt !== null && before[index]?.leftAt === null,
    ).length
    const isGone = change.row.goneAt !== null && row.goneAt === null
    if (joined === 0 && left === 0 && !isGone) return
    this.deps.logger.info('a followed collection changed', {
      tags: { collectionId },
      meta: { joined, left, isGone },
    })
  }

  private async failed(collectionId: number, error: string): Promise<void> {
    if (!this.notRead.has(collectionId)) {
      this.deps.logger.warn('collection refresh failed: what is held is kept', {
        tags: { collectionId },
        meta: { error },
      })
    }
    this.notRead.add(collectionId)
    await this.deps.follows.exclusive(async () => {
      const row = await this.store.get(collectionId)
      if (row !== undefined) await this.store.put({ ...row, failedAt: this.deps.now() })
    })
  }

  /**
   * How the movies that are new to a followed collection are followed, and which are to be followed now. One
   * that is followed already because of another collection is followed because of this one too.
   */
  private async newParts(
    collectionId: number,
    parts: readonly ListedPart[],
    movies: MovieFollows,
    addedAt: number | null,
  ): Promise<NewParts> {
    const [held, followed, stopped, known] = await Promise.all([
      this.deps.follows.copiesOf(parts.map(({ tmdbId }) => refOf(tmdbId))),
      movies.followed(),
      this.store.stopped(),
      this.store.parts(),
    ])
    const byCollection = new Set(
      known.flatMap(({ tmdbId, state }) => (state === 'auto' ? [tmdbId] : [])),
    )
    const stateOf = ({ tmdbId }: ListedPart, index: number): CollectionPartRow['state'] => {
      if (followed.has(tmdbId)) return byCollection.has(tmdbId) ? 'auto' : 'own'
      if (held[index]?.[0].some(({ filePath }) => filePath !== null) === true) return 'held'
      return stopped.has(tmdbId) ? 'stopped' : 'auto'
    }
    const rows = parts.map((part, index) => ({
      ...part,
      collectionId,
      state: stateOf(part, index),
      addedAt,
      leftAt: null,
    }))
    const toFollow = rows.filter(({ tmdbId, state }) => state === 'auto' && !followed.has(tmdbId))
    return { rows, toFollow }
  }

  // ── TMDB ─────────────────────────────────────────────────────────────

  private async provider(): Promise<MetadataProvider> {
    const tmdb = await this.deps.tmdb()
    if (tmdb === null) throw new FollowError('tmdb-not-configured', 'set the TMDB token first')
    return tmdb
  }

  /** What TMDB says now, asked once for everybody who waits; `null`: no such collection. */
  private ask(collectionId: number): Promise<ProviderCollection | null> {
    const running = this.asking.get(collectionId)
    if (running !== undefined) return running
    const asked = this.askNow(collectionId).finally(() => this.asking.delete(collectionId))
    this.asking.set(collectionId, asked)
    return asked
  }

  private async askNow(collectionId: number): Promise<ProviderCollection | null> {
    const tmdb = await this.provider()
    let answer: ProviderCollection | null | undefined
    try {
      answer = await tmdb.collection?.(collectionId)
    } catch (error) {
      throw new FollowError('tmdb-unavailable', messageOf(error))
    }
    if (answer === undefined || answer?.parts.length === 0) {
      throw new FollowError('tmdb-unavailable', 'the collection was answered without movies')
    }
    return answer
  }

  /**
   * The facts of these movies, those that are missing or old asked for again. It stops at the first
   * question without an answer: what was not read stays as it is held, or not known. A movie TMDB does not
   * have stays so too, and is asked for again only after {@link ABSENT_MS}.
   */
  private async readFacts(tmdbIds: readonly number[], areOldRead = true): Promise<void> {
    const now = this.deps.now()
    const facts = await this.deps.follows.facts.of(tmdbIds)
    const waiting = tmdbIds.filter((id) => {
      const absentAt = this.absent.get(id)
      if (absentAt !== undefined && now - absentAt < ABSENT_MS) return false
      const known = facts.get(id)
      return known === undefined || (areOldRead && areFactsStale(known, now))
    })
    if (waiting.length === 0) return
    const tmdb = await this.deps.tmdb()
    if (tmdb?.movieDates === undefined) return
    const read = async (): Promise<void> => {
      for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
        try {
          const dates = await tmdb.movieDates?.(matchOf({ tmdbId: id, title: '', year: null }))
          this.absent.delete(id)
          if (dates !== undefined) await this.deps.follows.facts.keep(id, dates, now)
        } catch (error) {
          // A movie TMDB does not have says nothing about the others.
          if (/\b404\b/.test(messageOf(error))) {
            this.noteAbsent(id, now)
            continue
          }
          const left = waiting.splice(0).length + 1
          this.deps.logger.warn('the dates and ratings of some movies were not read', {
            meta: { count: left, error: messageOf(error) },
          })
        }
      }
    }
    await Promise.all(Array.from({ length: FACTS_AT_ONCE }, read))
  }

  private noteAbsent(tmdbId: number, at: number): void {
    // The last one noted goes to the end, so the one dropped is the oldest.
    this.absent.delete(tmdbId)
    this.absent.set(tmdbId, at)
    const [oldest] = this.absent.keys()
    if (this.absent.size > ABSENT_MAX && oldest !== undefined) this.absent.delete(oldest)
  }

  // ── reads ────────────────────────────────────────────────────────────

  private async viewerOf({ userId, isAdmin }: CapCaller): Promise<CollectionViewer> {
    const sees = await this.deps.seesOf(userId)
    return {
      sees,
      isAdmin,
      isLimited: isLimitedBy(sees),
      today: dayOf(this.deps.now()),
    }
  }

  private async readsOf(
    heads: readonly CollectionHead[],
    userId: string,
  ): Promise<CollectionReads> {
    const ids = [
      ...new Set(heads.flatMap((h) => [...h.parts, ...h.departed]).map(({ tmdbId }) => tmdbId)),
    ]
    const { follows } = this.deps
    const [held, facts, followed, watched] = await Promise.all([
      follows.copiesOf(ids.map(refOf)),
      follows.facts.of(ids),
      follows.moviesOf(ids),
      this.deps.watchedBy(userId),
    ])
    const byId = new Map(ids.flatMap((id, i) => (held[i] === undefined ? [] : [[id, held[i]]])))
    return { held: byId, facts, follows: followed, watched }
  }

  private async followedHeads(collectionId?: number): Promise<readonly CollectionHead[]> {
    const rows = await this.store.all()
    const parts = await this.store.parts()
    const own = goneWith(parts)
    return rows
      .filter((row) => collectionId === undefined || row.collectionId === collectionId)
      .map((row) => {
        const listed = parts.filter((part) => part.collectionId === row.collectionId)
        return {
          collectionId: row.collectionId,
          name: row.name,
          posterUrl: row.posterUrl,
          checkedAt: row.checkedAt,
          isFollowed: true,
          isUnanswered: row.failedAt !== null,
          isGone: row.goneAt !== null,
          parts: listed.filter(({ leftAt }) => leftAt === null),
          departed: listed.filter(({ leftAt }) => leftAt !== null),
          goesWithIt: own(row.collectionId),
        }
      })
  }

  /** A collection nobody follows, as it was read a while ago or is now. */
  private async previewed(collectionId: number): Promise<CollectionHead> {
    const held = this.previews.get(collectionId)
    const headOf = ({ answer, at }: Preview, isUnanswered: boolean): CollectionHead => ({
      collectionId,
      name: answer.name,
      posterUrl: answer.poster,
      checkedAt: at,
      isFollowed: false,
      isUnanswered,
      isGone: false,
      parts: listedOf(answer),
      departed: [],
      goesWithIt: new Set(),
    })
    const at = this.deps.now()
    if (held !== undefined && at - held.at < PREVIEW_MS) return headOf(held, false)
    let answer: ProviderCollection | null
    try {
      answer = await this.ask(collectionId)
    } catch (error) {
      if (held === undefined) throw error
      return headOf(held, true)
    }
    if (answer === null) throw notFound(collectionId)
    const preview = { answer, at }
    // The last one read goes to the end, so the one dropped is the one nobody asked for the longest.
    this.previews.delete(collectionId)
    this.previews.set(collectionId, preview)
    const [oldest] = this.previews.keys()
    if (this.previews.size > PREVIEWS_MAX && oldest !== undefined) this.previews.delete(oldest)
    return headOf(preview, false)
  }

  private async headOf(collectionId: number): Promise<CollectionHead> {
    const [followed] = await this.followedHeads(collectionId)
    return followed ?? this.previewed(collectionId)
  }

  /** One collection as `caller` may see it. Refused as unknown when they may see none of it. */
  async get(collectionId: number, caller: CapCaller): Promise<MediaCollection> {
    const head = await this.headOf(collectionId)
    // The daily read keeps those of a followed one: here only what was never read is asked for.
    await this.readFacts(
      head.parts.map(({ tmdbId }) => tmdbId),
      !head.isFollowed,
    )
    const [reads, viewer] = await Promise.all([
      this.readsOf([head], caller.userId),
      this.viewerOf(caller),
    ])
    const view = collectionView(head, reads, viewer)
    if (view === null) throw notFound(collectionId)
    return view
  }

  /** The collection of a movie of the library, which `caller` may see. */
  async ofMovie(tmdbId: number | null, caller: CapCaller): Promise<MediaMovieCollection> {
    if (tmdbId === null) return { kind: 'none' }
    await this.readFacts([tmdbId])
    const facts = (await this.deps.follows.facts.of([tmdbId])).get(tmdbId)
    if (facts === undefined) return { kind: 'unknown' }
    const { collectionId, collectionName } = facts
    if (collectionId === null) return { kind: 'none' }
    try {
      return { kind: 'read', collection: await this.get(collectionId, caller) }
    } catch (error) {
      if (!(error instanceof FollowError)) throw error
      if (error.code === 'collection-not-found') return { kind: 'none' }
      this.deps.logger.debug('the collection of a movie was not read', {
        tags: { collectionId },
        meta: { error: error.message },
      })
      return { kind: 'unread', collectionId, name: collectionName ?? '' }
    }
  }

  /** The followed collections, by name, as they are held: nothing is asked of TMDB. */
  async list(caller: CapCaller): Promise<readonly MediaCollection[]> {
    const heads = await this.followedHeads()
    if (heads.length === 0) return []
    const [reads, viewer] = await Promise.all([
      this.readsOf(heads, caller.userId),
      this.viewerOf(caller),
    ])
    return heads
      .flatMap((head) => collectionView(head, reads, viewer) ?? [])
      .toSorted((a, b) => a.name.localeCompare(b.name))
  }

  /**
   * The collections matching a name. A person with an age limit is answered none: what is in one is not
   * rated before it is read, and its name alone tells of it.
   */
  async search(term: string, caller: CapCaller): Promise<readonly MediaCollectionHit[]> {
    const viewer = await this.viewerOf(caller)
    if (viewer.isLimited) {
      this.deps.logger.debug('collections not searched: the person has an age limit', {
        meta: { reason: 'age-limit', userId: caller.userId },
      })
      return []
    }
    const tmdb = await this.provider()
    let found: Awaited<ReturnType<NonNullable<MetadataProvider['searchCollections']>>> | undefined
    try {
      found = await tmdb.searchCollections?.(term)
    } catch (error) {
      throw new FollowError('tmdb-unavailable', messageOf(error))
    }
    const hits = (found ?? []).slice(0, COLLECTION_SEARCH_LIMIT)
    const heads = await Promise.all(
      hits.map(({ id }) => this.headOf(id).catch((error: unknown) => this.unreadHit(id, error))),
    )
    const reads = await this.readsOf(
      heads.flatMap((head) => head ?? []),
      caller.userId,
    )
    return hits.flatMap((hit, index): readonly MediaCollectionHit[] => {
      const head = heads[index] ?? null
      const named = { collectionId: hit.id, name: hit.name, onlinePosterUrl: hit.poster }
      if (head === null) return [{ ...named, counts: null, followed: false }]
      const view = collectionView(head, reads, viewer)
      if (view === null) return []
      const { total, inLibrary } = view.counts
      return [{ ...named, counts: { total, inLibrary }, followed: view.followed }]
    })
  }

  private unreadHit(collectionId: number, error: unknown): null {
    this.deps.logger.debug('a collection that was found could not be read', {
      tags: { collectionId },
      meta: { error: messageOf(error) },
    })
    return null
  }

  /** The movies that joined the followed collections, for as long as they are followed and missing. */
  async joined(): Promise<readonly JoinedMovies[]> {
    const parts = (await this.store.parts()).filter(
      ({ addedAt, leftAt }) => addedAt !== null && leftAt === null,
    )
    if (parts.length === 0) return []
    const ids = parts.map(({ tmdbId }) => tmdbId)
    const { follows } = this.deps
    const [held, followed, rows] = await Promise.all([
      follows.copiesOf(ids.map(refOf)),
      follows.moviesOf(ids),
      this.store.all(),
    ])
    return rows.flatMap(({ collectionId, name }) => {
      const movies = parts.flatMap((part, index): readonly JoinedMovie[] => {
        const follow = followed.get(part.tmdbId)
        const title = held[index]
        const isOurs = part.collectionId === collectionId && part.addedAt !== null
        if (!isOurs || part.addedAt === null || follow === undefined || title === undefined) {
          return []
        }
        if (title[0].some(({ filePath }) => filePath !== null)) return []
        return [
          {
            title: refOf(part.tmdbId),
            name: part.title,
            addedAt: part.addedAt,
            isRead: (follow.datesCheckedAt ?? null) !== null,
            homeDate: follow.homeDate ?? null,
            cinemaDate: follow.cinemaDate ?? null,
            held: title,
          },
        ]
      })
      return movies.length === 0 ? [] : [{ collectionId, name, movies }]
    })
  }

  // ── follow / unfollow ────────────────────────────────────────────────

  /** Follows a collection and every movie of it that has no file, no follow and was not stopped. */
  async follow(collectionId: number, caller: CapCaller): Promise<MediaCollectionFollowed> {
    // Also who asks for one they may not see is refused here, before anything is written.
    const before = await this.get(collectionId, caller)
    const added = before.followed ? [] : await this.followHead(await this.headOf(collectionId))
    const collection = await this.get(collectionId, caller)
    const mine = new Set(added)
    const { total, missing, upcoming, undated, unread } = countsOf(
      collection.parts.filter(({ tmdbId }) => mine.has(tmdbId)),
    )
    return { collection, added: { total, missing, upcoming, undated, unread } }
  }

  /** The movies it followed. */
  private async followHead(head: CollectionHead): Promise<readonly number[]> {
    const { collectionId, name, posterUrl, checkedAt } = head
    return this.deps.follows.exclusive(async (movies) => {
      // Somebody else may have followed it meanwhile.
      if ((await this.store.get(collectionId)) !== undefined) return []
      const { rows, toFollow } = await this.newParts(collectionId, head.parts, movies, null)
      const followedAt = this.deps.now()
      const row: CollectionRow = {
        collectionId,
        name,
        posterUrl,
        followedAt,
        checkedAt,
        failedAt: head.isUnanswered ? followedAt : null,
        pending: null,
        pendingAt: null,
        goneAt: null,
      }
      await movies.add(toFollow.map(newFollowOf), [partsWrite(rows), headWrite(row)])
      return toFollow.map(({ tmdbId }) => tmdbId)
    })
  }

  /** Stops a collection and the movies it had followed itself. */
  unfollow(collectionId: number): Promise<{ readonly removed: boolean }> {
    return this.deps.follows.exclusive(async (movies) => {
      if ((await this.store.get(collectionId)) === undefined) return { removed: false }
      const goes = goneWith(await this.store.parts())(collectionId)
      await movies.remove([...goes], removalWrites(collectionId))
      return { removed: true }
    })
  }

  /** Reads a followed collection now, for somebody who waits for it. */
  async refresh(collectionId: number, caller: CapCaller): Promise<MediaCollection> {
    if ((await this.store.get(collectionId)) === undefined) throw notFound(collectionId)
    await this.refreshNow(collectionId)
    return this.get(collectionId, caller)
  }
}

/** The movies whose follow goes when a collection is stopped: no other one, and nobody, follows them. */
const goneWith =
  (parts: readonly CollectionPartRow[]) =>
  (collectionId: number): ReadonlySet<number> => {
    const elsewhere = new Set(
      parts.flatMap((part) =>
        part.collectionId !== collectionId && part.state === 'auto' ? [part.tmdbId] : [],
      ),
    )
    return new Set(
      parts.flatMap((part) =>
        part.collectionId === collectionId && part.state === 'auto' && !elsewhere.has(part.tmdbId)
          ? [part.tmdbId]
          : [],
      ),
    )
  }

const notFound = (collectionId: number): FollowError =>
  new FollowError('collection-not-found', `there is no collection ${String(collectionId)}`)
