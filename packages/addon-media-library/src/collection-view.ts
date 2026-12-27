/** A collection as one person sees it, with no I/O: where each of its movies stands, and how many. */
import type {
  MediaCollection,
  MediaCollectionCounts,
  MediaCollectionPart,
  MediaCollectionPartState,
} from '@dominevo/types'
import type { HeldTitle, SeesTitle } from './follow-service.js'
import { posterPathOf } from './library-store.js'
import type { CollectionPartRow, FollowedRow, MovieFactsRow } from './rows.js'
import { tmdbYearOf } from './tmdb.js'

export type ListedPart = Pick<CollectionPartRow, 'tmdbId' | 'title' | 'releaseDate' | 'posterUrl'>

/** What is known of the movies of some collections, read once for all of them. */
export interface CollectionReads {
  readonly held: ReadonlyMap<number, HeldTitle>
  readonly facts: ReadonlyMap<number, MovieFactsRow>
  readonly follows: ReadonlyMap<number, FollowedRow>
  /** The library items the person who asks has watched. */
  readonly watched: ReadonlySet<string>
}

export interface CollectionViewer {
  readonly sees: SeesTitle
  /** An age limit applies: a movie with no file and no rating read yet is not shown. */
  readonly isLimited: boolean
  /** Only an administrator is told what the household follows. */
  readonly isAdmin: boolean
  readonly today: string
}

export interface CollectionHead {
  readonly collectionId: number
  readonly name: string
  readonly posterUrl: string | null
  readonly checkedAt: number
  readonly isFollowed: boolean
  readonly isUnanswered: boolean
  readonly isGone: boolean
  readonly parts: readonly ListedPart[]
  /** Movies that left it. */
  readonly departed: readonly ListedPart[]
  /** The movies whose follow goes when it is stopped. */
  readonly goesWithIt: ReadonlySet<number>
}

const EMPTY_HELD: HeldTitle = [[], undefined]

/** What a person with any age limit may not see. */
const FOR_ADULTS = { certification: '18', certificationCountry: null }

/** Whether an age limit applies to the person this rule is of. */
export function isLimitedBy(sees: SeesTitle): boolean {
  return !sees([], FOR_ADULTS)
}

/** Whether a person may be told that a title exists: with an age limit, no movie whose rating was not read. */
export function mayBeTold(
  [copies, rating]: HeldTitle,
  { sees, isLimited }: Pick<CollectionViewer, 'sees' | 'isLimited'>,
): boolean {
  if (copies.length === 0 && rating === undefined && isLimited) return false
  return sees(copies, rating)
}

function isShown(
  tmdbId: number,
  { held, facts }: CollectionReads,
  viewer: CollectionViewer,
): boolean {
  const [copies] = held.get(tmdbId) ?? EMPTY_HELD
  return mayBeTold([copies, facts.get(tmdbId)], viewer)
}

function dated(
  homeDate: string | null,
  cinemaDate: string | null,
  today: string,
): MediaCollectionPartState {
  if (homeDate !== null) return homeDate <= today ? 'missing' : 'upcoming'
  return cinemaDate === null ? 'undated' : 'upcoming'
}

function partView(
  part: ListedPart,
  { held, facts, follows, watched }: CollectionReads,
  { isAdmin, today }: CollectionViewer,
  isFollowed: boolean,
): MediaCollectionPart {
  const [copies] = held.get(part.tmdbId) ?? EMPTY_HELD
  const filed = copies.find((row) => row.filePath !== null)
  const linked = filed ?? copies[0]
  const follow = follows.get(part.tmdbId)
  const known = facts.get(part.tmdbId)
  const homeDate = known?.homeDate ?? null
  const cinemaDate = known?.cinemaDate ?? null
  const stateOf = (): MediaCollectionPartState => {
    if (filed !== undefined) {
      return copies.some(({ id }) => watched.has(id)) ? 'watched' : 'in-library'
    }
    if (isAdmin && isFollowed && follow === undefined) return 'not-followed'
    return known === undefined ? 'unread' : dated(homeDate, cinemaDate, today)
  }
  return {
    tmdbId: part.tmdbId,
    title: part.title,
    year: tmdbYearOf(part.releaseDate ?? cinemaDate ?? homeDate),
    state: stateOf(),
    releaseDate: homeDate,
    cinemaDate,
    libraryItemId: linked?.id ?? null,
    posterPath: linked === undefined ? null : posterPathOf(linked, filed !== undefined),
    onlinePosterUrl: part.posterUrl,
    followId: isAdmin ? (follow?.id ?? null) : null,
  }
}

export function countsOf(parts: readonly MediaCollectionPart[]): MediaCollectionCounts {
  const count = (...states: readonly MediaCollectionPartState[]): number =>
    parts.filter(({ state }) => states.includes(state)).length
  return {
    total: parts.length,
    inLibrary: count('watched', 'in-library'),
    missing: count('missing'),
    upcoming: count('upcoming'),
    undated: count('undated'),
    notFollowed: count('not-followed'),
    unread: count('unread'),
  }
}

/** By date, those without one last. */
function byRelease(a: ListedPart, b: ListedPart): number {
  if (a.releaseDate !== b.releaseDate) {
    if (a.releaseDate === null) return 1
    if (b.releaseDate === null) return -1
    return a.releaseDate < b.releaseDate ? -1 : 1
  }
  return a.title.localeCompare(b.title)
}

/** The collection without what the person who asks may not see; `null` when that is all of it. */
export function collectionView(
  head: CollectionHead,
  reads: CollectionReads,
  viewer: CollectionViewer,
): MediaCollection | null {
  const shown = head.parts.filter(({ tmdbId }) => isShown(tmdbId, reads, viewer))
  if (shown.length === 0) return null
  const parts = shown
    .toSorted(byRelease)
    .map((part) => partView(part, reads, viewer, head.isFollowed))
  const departed = viewer.isAdmin
    ? head.departed.filter(
        ({ tmdbId }) => reads.follows.has(tmdbId) && isShown(tmdbId, reads, viewer),
      )
    : []
  return {
    collectionId: head.collectionId,
    name: head.name,
    onlinePosterUrl: head.posterUrl,
    followed: viewer.isAdmin && head.isFollowed,
    followedByIt: parts.filter(
      ({ tmdbId, followId }) => followId !== null && head.goesWithIt.has(tmdbId),
    ).length,
    parts,
    counts: countsOf(parts),
    checkedAt: head.checkedAt,
    unanswered: head.isUnanswered,
    gone: viewer.isAdmin && head.isGone,
    departed: departed.map(({ tmdbId, title }) => ({ tmdbId, title })),
  }
}
