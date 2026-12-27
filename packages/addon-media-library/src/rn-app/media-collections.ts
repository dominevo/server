/**
 * media-collections — a collection of films, pure: read from the hub's answer and put in words. Where
 * each of its films stands is the hub's own word, for the person who asks: nothing is counted here that
 * the hub left out.
 */
import type {
  Followed,
  MediaCollection,
  MediaCollectionCounts,
  MediaCollectionFollowed,
  MediaCollectionHit,
  MediaCollectionPart,
  MediaCollectionPartState,
  MediaMovieCollection,
} from '@dominevo/types'
import {
  dated,
  dayKey,
  isWire,
  lacksSomething,
  text,
  titleKey,
  whole,
  type Clock,
  type FollowPill,
  type Phrase,
} from './media-catalogue.js'

const PART_PILL: Readonly<Record<MediaCollectionPartState, FollowPill>> = {
  watched: { tone: 'online', key: 'media.collection.watched' },
  'in-library': { tone: 'online', key: 'media.catalogue.inLibrary' },
  missing: { tone: 'degraded', key: 'media.catalogue.missing' },
  upcoming: { tone: 'unknown', key: 'media.catalogue.upcoming' },
  undated: { tone: 'unknown', key: 'media.collection.undated', icon: null },
  'not-followed': { tone: 'unknown', key: 'media.collection.notFollowed', icon: 'minus' },
  unread: { tone: 'unknown', key: 'media.catalogue.notRead', icon: null },
}

const isState = (value: unknown): value is MediaCollectionPartState =>
  typeof value === 'string' && value in PART_PILL

function parsePart(raw: unknown): MediaCollectionPart | null {
  if (!isWire(raw)) return null
  const tmdbId = whole(raw.tmdbId)
  const title = text(raw.title)
  if (tmdbId === null || title === null || !isState(raw.state)) return null
  return {
    tmdbId,
    title,
    year: whole(raw.year),
    state: raw.state,
    releaseDate: text(raw.releaseDate),
    cinemaDate: text(raw.cinemaDate),
    libraryItemId: text(raw.libraryItemId),
    posterPath: text(raw.posterPath),
    onlinePosterUrl: text(raw.onlinePosterUrl),
    followId: text(raw.followId),
  }
}

/** Every number, or none of them: a count that is missing is not a zero. */
function parseCounts(raw: unknown): MediaCollectionCounts | null {
  if (!isWire(raw)) return null
  const total = whole(raw.total)
  const inLibrary = whole(raw.inLibrary)
  const missing = whole(raw.missing)
  const upcoming = whole(raw.upcoming)
  const undated = whole(raw.undated)
  const notFollowed = whole(raw.notFollowed)
  const unread = whole(raw.unread)
  if (total === null || inLibrary === null || missing === null || upcoming === null) return null
  if (undated === null || notFollowed === null || unread === null) return null
  return { total, inLibrary, missing, upcoming, undated, notFollowed, unread }
}

export function parseCollection(raw: unknown): MediaCollection | null {
  if (!isWire(raw) || !Array.isArray(raw.parts)) return null
  const collectionId = whole(raw.collectionId)
  const name = text(raw.name)
  const checkedAt = whole(raw.checkedAt)
  const counts = parseCounts(raw.counts)
  const parts = raw.parts.map(parsePart).filter((part) => part !== null)
  if (collectionId === null || name === null || checkedAt === null || counts === null) return null
  // a film that could not be read would make the counts say more than the list
  if (parts.length !== raw.parts.length) return null
  const departed: readonly unknown[] = Array.isArray(raw.departed) ? raw.departed : []
  return {
    collectionId,
    name,
    onlinePosterUrl: text(raw.onlinePosterUrl),
    followed: raw.followed === true,
    followedByIt: whole(raw.followedByIt) ?? 0,
    parts,
    counts,
    checkedAt,
    unanswered: raw.unanswered === true,
    gone: raw.gone === true,
    departed: departed.flatMap((one) => {
      const tmdbId = isWire(one) ? whole(one.tmdbId) : null
      const title = isWire(one) ? text(one.title) : null
      return tmdbId === null || title === null ? [] : [{ tmdbId, title }]
    }),
  }
}

export function parseMovieCollection(raw: unknown): MediaMovieCollection | null {
  if (!isWire(raw)) return null
  if (raw.kind === 'none' || raw.kind === 'unknown') return { kind: raw.kind }
  if (raw.kind === 'read') {
    const collection = parseCollection(raw.collection)
    return collection === null ? null : { kind: 'read', collection }
  }
  const collectionId = whole(raw.collectionId)
  const name = text(raw.name)
  if (raw.kind !== 'unread' || collectionId === null) return null
  return { kind: 'unread', collectionId, name: name ?? '' }
}

export function parseCollectionHit(raw: unknown): MediaCollectionHit | null {
  if (!isWire(raw)) return null
  const collectionId = whole(raw.collectionId)
  const name = text(raw.name)
  if (collectionId === null || name === null) return null
  const total = isWire(raw.counts) ? whole(raw.counts.total) : null
  const inLibrary = isWire(raw.counts) ? whole(raw.counts.inLibrary) : null
  return {
    collectionId,
    name,
    onlinePosterUrl: text(raw.onlinePosterUrl),
    counts: total === null || inLibrary === null ? null : { total, inLibrary },
    followed: raw.followed === true,
  }
}

export function parseCollectionFollowed(raw: unknown): MediaCollectionFollowed | null {
  if (!isWire(raw) || !isWire(raw.added)) return null
  const collection = parseCollection(raw.collection)
  const total = whole(raw.added.total)
  if (collection === null || total === null) return null
  return {
    collection,
    added: {
      total,
      missing: whole(raw.added.missing) ?? 0,
      upcoming: whole(raw.added.upcoming) ?? 0,
      undated: whole(raw.added.undated) ?? 0,
      unread: whole(raw.added.unread) ?? 0,
    },
  }
}

// ── words ──────────────────────────────────────────────────────────────

export const partPill = ({ state }: MediaCollectionPart): FollowPill => PART_PILL[state]

export const isHeld = ({ state }: MediaCollectionPart): boolean =>
  state === 'watched' || state === 'in-library'

const yearPhrase = (year: number | null): readonly Phrase[] =>
  year === null ? [] : [{ key: 'media.catalogue.year', values: { year } }]

const homePhrase = (date: string, clock: Clock): Phrase =>
  dated(date, clock, 'media.collection.homeToday', 'media.collection.homeOn')

const cinemaPhrase = (date: string, clock: Clock): Phrase =>
  dated(date, clock, 'media.collection.cinemaToday', 'media.collection.cinemaFrom')

/** The line of a film on the page of its collection: its days while it is not here, its year once it is. */
export function partLine(part: MediaCollectionPart, clock: Clock): readonly Phrase[] {
  const { releaseDate, cinemaDate } = part
  if (isHeld(part)) return yearPhrase(part.year)
  if (part.state === 'unread') return yearPhrase(part.year)
  if (releaseDate === null && cinemaDate === null) return [{ key: 'media.collection.announced' }]
  const isOut = releaseDate !== null && releaseDate <= dayKey(clock.now)
  return [
    ...(cinemaDate === null || isOut ? [] : [cinemaPhrase(cinemaDate, clock)]),
    ...(releaseDate === null ? [] : [homePhrase(releaseDate, clock)]),
  ]
}

/** The line under its poster, where there is room for one thing: the day only while it is to come. */
export function partNote(
  part: MediaCollectionPart,
  currentId: string,
  clock: Clock,
): readonly Phrase[] {
  if (part.state === 'undated') return [{ key: 'media.collection.announcedShort' }]
  if (part.state === 'upcoming') {
    const [first] = partLine(
      { ...part, cinemaDate: part.releaseDate ? null : part.cinemaDate },
      clock,
    )
    return first === undefined ? [] : [first]
  }
  return [
    ...yearPhrase(part.year),
    ...(part.libraryItemId === currentId ? [{ key: 'media.collection.thisFilm' }] : []),
  ]
}

/** "3 of 7 in the library, 1 coming". */
export function countsPhrases({
  total,
  inLibrary,
  upcoming,
}: MediaCollectionCounts): readonly Phrase[] {
  return [
    { key: 'media.catalogue.seasonHave', values: { have: inLibrary, total } },
    ...(upcoming === 0
      ? []
      : [{ key: 'media.catalogue.episodesAhead', values: { count: upcoming } }]),
  ]
}

/** What a collection lacks, in a word. A film whose dates were not read may be missing: said so. */
export function collectionPill({ counts }: MediaCollection): FollowPill {
  if (counts.missing > 0)
    return {
      tone: 'degraded',
      key: 'media.catalogue.missingCount',
      values: { count: counts.missing },
    }
  if (counts.unread > 0) return { tone: 'unknown', key: 'media.catalogue.notRead', icon: null }
  if (counts.inLibrary === counts.total) return { tone: 'online', key: 'media.catalogue.complete' }
  return counts.inLibrary === 0
    ? { tone: 'unknown', key: 'media.catalogue.notOut' }
    : { tone: 'online', key: 'media.catalogue.upToDate' }
}

/** "Collection · 7 films · since 2014". */
export function collectionFacts({ parts, counts }: MediaCollection): readonly Phrase[] {
  const years = parts.map(({ year }) => year).filter((year) => year !== null)
  return [
    { key: 'media.collection.kind' },
    { key: 'media.collection.films', values: { count: counts.total } },
    ...(years.length === 0
      ? []
      : [{ key: 'media.collection.since', values: { year: Math.min(...years) } }]),
  ]
}

const counted = (key: string, count: number): readonly Phrase[] =>
  count === 0 ? [] : [{ key, values: { count } }]

/** What the three numbers of the page leave out. */
export const besidesPhrases = ({
  undated,
  notFollowed,
  unread,
}: MediaCollectionCounts): readonly Phrase[] => [
  ...counted('media.collection.besidesUndated', undated),
  ...counted('media.collection.besidesNotFollowed', notFollowed),
  ...counted('media.collection.besidesUnread', unread),
]

/** What following it added, by where each film stands. */
export const addedPhrases = ({
  missing,
  upcoming,
  undated,
  unread,
}: MediaCollectionFollowed['added']): readonly Phrase[] => [
  ...counted('media.collection.addedMissing', missing),
  ...counted('media.collection.addedUpcoming', upcoming),
  ...counted('media.collection.addedUndated', undated),
  ...counted('media.collection.addedUnread', unread),
]

/** The hub knows no such collection, or none this person may see. */
export const isCollectionGone = (error: unknown): boolean =>
  error instanceof Error && error.message.includes('collection-not-found')

/** How many films following it would add: the ones with neither a file nor a follow of their own. */
export const toAdd = ({ parts }: MediaCollection): number =>
  parts.filter((part) => !isHeld(part) && part.followId === null).length

// ── the list of the followed ───────────────────────────────────────────

/** One row of the Catalogue: a followed title, or a followed collection in place of its films. */
export type CatalogueEntry =
  | { readonly kind: 'title'; readonly name: string; readonly title: Followed }
  | { readonly kind: 'collection'; readonly name: string; readonly collection: MediaCollection }

/** The followed titles and collections by name. A film of a followed collection has no row of its own. */
export function catalogueEntries(
  followed: readonly Followed[],
  collections: readonly MediaCollection[],
): readonly CatalogueEntry[] {
  const inside = new Set(
    collections.flatMap(({ parts }) => parts.map(({ tmdbId }) => titleKey('movie', tmdbId))),
  )
  return [
    ...followed
      .filter((title) => !inside.has(titleKey(title.kind, title.tmdbId)))
      .map((title): CatalogueEntry => ({ kind: 'title', name: title.title, title })),
    ...collections.map(
      (collection): CatalogueEntry => ({ kind: 'collection', name: collection.name, collection }),
    ),
  ].sort((a, b) => a.name.localeCompare(b.name))
}

export const entryLacks = (entry: CatalogueEntry, now: number): boolean =>
  entry.kind === 'title' ? lacksSomething(entry.title, now) : entry.collection.counts.missing > 0

/** What a search looks at: a collection is found by the title of any of its films too. */
export const entryWords = (entry: CatalogueEntry): readonly string[] =>
  entry.kind === 'title'
    ? [entry.name]
    : [entry.name, ...entry.collection.parts.map(({ title }) => title)]
