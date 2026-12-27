/**
 * MediaCatalogueFollowed — the titles the household follows, each with what it lacks and what comes next,
 * all of them or only the ones with something missing. A collection of films is one row, in place of them. While there is a text in the search field: the
 * ones it matches, at once, and under them the titles found online to follow.
 */
import React, { memo, useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { EmptyState, StatusPill, useKitTheme } from '@dominevo/viewer-kit'
import type { Followed, FollowCalendarItem, MediaCollectionHit } from '@dominevo/types'
import {
  calendarByTitle,
  followedLine,
  followedPill,
  noonToday,
  refusalOf,
  titleKey,
  type CatalogueHit,
  type TitleKind,
} from '../media-catalogue.js'
import { entryLacks, entryWords, type CatalogueEntry } from '../media-collections.js'
import { matching } from '../media-fuzzy.js'
import { followedPath } from '../media-routes.js'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useTitleHits, type CatalogueWrites } from '../use-catalogue.js'
import { useCollectionHits, useCollectionWrites } from '../use-collections.js'
import { useMediaLanguage, useMediaUrls } from '../use-media.js'
import { useMediaNav } from '../use-media-nav.js'
import { useMediaT } from '../use-media-t.js'
import {
  CatalogueHeading,
  CatalogueList,
  CatalogueListSkeleton,
  CataloguePill,
  usePhrases,
  type CatalogueShape,
  type ListQuery,
} from './MediaCatalogueParts.js'
import { MediaCatalogueRow } from './MediaCatalogueRow.js'
import { MediaCollectionRow } from './MediaCollectionRow.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'

export interface MediaCatalogueFollowedProps {
  /** The followed titles and collections, a row each (`catalogueEntries`). */
  readonly query: ListQuery<CatalogueEntry>
  /** What comes out next; `null` while it is not known. */
  readonly calendar: readonly FollowCalendarItem[] | null
  /** Only the titles with something missing. */
  readonly onlyMissing: boolean
  readonly onShowAll: () => void
  /** The text looked for among them; empty shows them all. */
  readonly search: string
  readonly writes: CatalogueWrites
  /** The collections a write is under way for. */
  readonly pendingCollections: ReadonlySet<number>
}

/** Nothing of a title is in the calendar: always the same list, so its row is not drawn again. */
const NOTHING_AHEAD: readonly FollowCalendarItem[] = []

interface FollowedRowProps {
  readonly entry: Followed
  /** What the calendar has of this title; `null` while it is not known. */
  readonly ahead: readonly FollowCalendarItem[] | null
  readonly first: boolean
  readonly busy: boolean
  /** The same for the whole day (`noonToday`). */
  readonly now: number
}

/** Drawn again only when something of its title changes, not at each key typed in a search. */
const FollowedRow = memo(function FollowedRow({
  entry,
  ahead,
  first,
  busy,
  now,
}: FollowedRowProps): React.JSX.Element {
  const t = useMediaT()
  const language = useMediaLanguage()
  const urls = useMediaUrls()
  const nav = useMediaNav()
  const say = usePhrases()
  const pill = followedPill(entry, now)
  return (
    <MediaCatalogueRow
      testID={`media-followed-${titleKey(entry.kind, entry.tmdbId)}`}
      first={first}
      title={entry.title}
      line={say(followedLine(entry, ahead, { now, language }))}
      poster={{
        uri: urls.resolve(entry.posterPath ?? entry.onlinePosterUrl ?? null),
        headersFor: urls.headersFor,
      }}
      busy={busy}
      end={<CataloguePill pill={pill} />}
      endLabel={t(pill.key, pill.values)}
      onPress={() => nav.open(followedPath(entry.kind, entry.tmdbId))}
    />
  )
})

export function MediaCatalogueFollowed({
  query,
  calendar,
  onlyMissing,
  onShowAll,
  search,
  writes,
  pendingCollections,
}: MediaCatalogueFollowedProps): React.JSX.Element {
  const t = useMediaT()
  const now = noonToday(Date.now())
  const ahead = useMemo(() => (calendar === null ? null : calendarByTitle(calendar)), [calendar])
  const row = (one: CatalogueEntry, index: number): React.JSX.Element => {
    if (one.kind === 'collection')
      return (
        <MediaCollectionRow
          key={`collection:${one.collection.collectionId}`}
          collection={one.collection}
          first={index === 0}
          busy={pendingCollections.has(one.collection.collectionId)}
        />
      )
    const entry = one.title
    const key = titleKey(entry.kind, entry.tmdbId)
    return (
      <FollowedRow
        key={key}
        entry={entry}
        ahead={ahead === null ? null : (ahead.get(entry.id) ?? NOTHING_AHEAD)}
        first={index === 0}
        busy={writes.pending.has(key)}
        now={now}
      />
    )
  }
  return (
    <CatalogueList
      query={query}
      failedTitle={t('media.catalogue.followedFailed')}
      shape={search === '' ? { poster: true } : SEARCHED_SHAPE}
    >
      {(all) => {
        if (search !== '')
          return all.length === 0 ? null : (
            <FoundFollowed search={search} rows={matching(all, search, entryWords)}>
              {row}
            </FoundFollowed>
          )
        if (all.length === 0)
          return (
            <EmptyState
              icon="library"
              title={t('media.catalogue.empty')}
              body={t('media.catalogue.emptyBody')}
            />
          )
        const rows = onlyMissing ? all.filter((entry) => entryLacks(entry, now)) : all
        if (rows.length === 0)
          return (
            <EmptyState
              icon="check"
              title={t('media.catalogue.nothingMissing')}
              // a title never read online may lack something: then this is not said
              {...(all.some(isUnread) ? {} : { body: t('media.catalogue.nothingMissingBody') })}
              action={{ label: t('media.catalogue.showAllTitles'), onPress: onShowAll }}
            />
          )
        return rows.map(row)
      }}
    </CatalogueList>
  )
}

/** Something of it was never read online: it may be out. */
const isUnread = (entry: CatalogueEntry): boolean =>
  entry.kind === 'title'
    ? entry.title.catalogRefreshedAt === null
    : entry.collection.counts.unread > 0

/** "7 titles and 2 collections"; `null` when there is nothing to count. */
export function useEntriesCount(): (entries: readonly CatalogueEntry[]) => string | null {
  const t = useMediaT()
  return (entries) => {
    const collections = entries.filter(({ kind }) => kind === 'collection').length
    const titles = entries.length - collections
    const words = {
      titles: t('media.catalogue.titles', { count: titles }),
      collections: t('media.collection.collections', { count: collections }),
    }
    if (entries.length === 0) return null
    if (collections === 0) return words.titles
    return titles === 0 ? words.collections : t('media.collection.titlesAnd', words)
  }
}

interface FoundFollowedProps {
  readonly search: string
  readonly rows: readonly CatalogueEntry[]
  readonly children: (entry: CatalogueEntry, index: number) => React.ReactNode
}

/** The followed titles a search matches, or the word that none does: both before anything is asked online. */
function FoundFollowed({ search, rows, children }: FoundFollowedProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const count = useEntriesCount()(rows)
  return (
    <View testID="media-catalogue-among-followed">
      <CatalogueHeading
        text={t('media.catalogue.amongFollowed')}
        {...(count === null ? {} : { count })}
      />
      {rows.length === 0 ? (
        <Text style={[styles.none, { color: colors.foregroundMuted }]}>
          {t('media.catalogue.noFollowedMatch', { query: search })}
        </Text>
      ) : (
        rows.map(children)
      )}
    </View>
  )
}

const NOTHING_SHOWN: ReadonlySet<string> = new Set()

export interface MediaCatalogueHitsProps {
  /** What was asked online: the text once it is still. Empty while it is not still for the first time. */
  readonly term: string
  /** What is followed, when it is known: the later word on a title found before it was followed. */
  readonly followed: readonly Followed[] | undefined
  /** The rows above, when they are known: a match among them is not found again. */
  readonly entries: readonly CatalogueEntry[] | undefined
  readonly writes: CatalogueWrites
}

/** The titles found online. A new text is a new search, with its own idea of what was followed before it. */
export function MediaCatalogueHits(props: MediaCatalogueHitsProps): React.JSX.Element {
  const t = useMediaT()
  if (props.term !== '') return <Hits key={props.term} {...props} />
  return (
    <View>
      <CatalogueHeading text={t('media.catalogue.toFollow')} />
      <CatalogueListSkeleton {...SEARCHED_SHAPE} />
    </View>
  )
}

function Hits(props: MediaCatalogueHitsProps): React.JSX.Element {
  const t = useMediaT()
  // A match followed before the search stands in the group above. One followed from here stays where it was tapped.
  const [above] = useState<ReadonlySet<string>>(() =>
    props.followed === undefined
      ? NOTHING_SHOWN
      : new Set(
          matching(props.followed, props.term, (entry) => entry.title).map((entry) =>
            titleKey(entry.kind, entry.tmdbId),
          ),
        ),
  )
  const [collectionsAbove] = useState<ReadonlySet<number>>(
    () =>
      new Set(
        matching(props.entries ?? [], props.term, entryWords).flatMap((entry) =>
          entry.kind === 'collection' ? [entry.collection.collectionId] : [],
        ),
      ),
  )
  const series = useTitleHits('series', props.term)
  const movies = useTitleHits('movie', props.term)
  const collections = useCollectionHits(props.term)
  // Without a key for the online database both searches are refused for the same reason: said once.
  if (refusalOf(series.error) === 'not-configured' || refusalOf(movies.error) === 'not-configured')
    return <NothingOnline title={t('media.catalogue.notConfigured')} />
  if ([series, movies, collections].every(({ data }) => data?.length === 0))
    return <NothingOnline title={t('media.search.none', { query: props.term })} />
  return (
    <View testID="media-catalogue-hits">
      <HitGroup {...props} above={above} kind="series" query={series} />
      <HitGroup {...props} above={above} kind="movie" query={movies} />
      <CollectionHits query={collections} above={collectionsAbove} />
    </View>
  )
}

function NothingOnline({ title }: { readonly title: string }): React.JSX.Element {
  const t = useMediaT()
  return (
    <View>
      <CatalogueHeading text={t('media.catalogue.toFollow')} />
      <EmptyState icon="search" title={title} />
    </View>
  )
}

interface HitGroupProps extends MediaCatalogueHitsProps {
  readonly kind: TitleKind
  readonly query: ListQuery<CatalogueHit>
  /** The titles shown among the followed ones. */
  readonly above: ReadonlySet<string>
}

const HIT_WORDS = {
  series: { headingKey: 'media.catalogue.toFollowSeries', kind: 'media.catalogue.kindSeries' },
  movie: { headingKey: 'media.catalogue.toFollowMovies', kind: 'media.catalogue.kindMovie' },
} as const

/** The two groups of a search share the page. */
const HIT_GROUP_SHARE = 0.5
const SEARCHED_SHAPE: CatalogueShape = { poster: true, share: HIT_GROUP_SHARE }

function HitGroup({
  kind,
  query,
  above,
  followed,
  writes,
}: HitGroupProps): React.JSX.Element | null {
  const t = useMediaT()
  const urls = useMediaUrls()
  const isNew = (hit: CatalogueHit): boolean => !above.has(titleKey(kind, hit.tmdbId))
  if (query.data !== undefined && !query.data.some(isNew) && !query.isError) return null
  const known =
    followed === undefined
      ? null
      : new Set(followed.map((entry) => titleKey(entry.kind, entry.tmdbId)))
  return (
    <View>
      <CatalogueHeading text={t(HIT_WORDS[kind].headingKey)} />
      <CatalogueList query={query} failedTitle={t('media.search.failed')} shape={SEARCHED_SHAPE}>
        {(hits) =>
          hits.filter(isNew).map((hit, index) => {
            const key = titleKey(kind, hit.tmdbId)
            const busy = writes.pending.has(key)
            return (
              <MediaCatalogueRow
                key={key}
                testID={`media-hit-${key}`}
                first={index === 0}
                title={hit.title}
                line={[t(HIT_WORDS[kind].kind), ...(hit.year === null ? [] : [hit.year])].join(
                  ' · ',
                )}
                poster={{ uri: urls.resolve(hit.posterPath), headersFor: urls.headersFor }}
                end={
                  !busy && (known?.has(key) ?? hit.followed) ? (
                    <StatusPill
                      size="sm"
                      status="online"
                      label={t('media.catalogue.followedMark')}
                    />
                  ) : (
                    <View style={styles.button}>
                      <MediaOutlineButton
                        icon="plus"
                        label={t(busy ? 'media.catalogue.following' : 'media.catalogue.follow')}
                        disabled={busy}
                        testID={`media-follow-${key}`}
                        onPress={() => writes.follow(hit)}
                      />
                    </View>
                  )
                }
              />
            )
          })
        }
      </CatalogueList>
    </View>
  )
}

interface CollectionHitsProps {
  readonly query: ListQuery<MediaCollectionHit>
  /** The collections shown among the followed ones. */
  readonly above: ReadonlySet<number>
}

/** The collections found online. One followed from here says what it added, and can be taken back. */
function CollectionHits({ query, above }: CollectionHitsProps): React.JSX.Element | null {
  const t = useMediaT()
  const urls = useMediaUrls()
  const writes = useCollectionWrites()
  /** How many films each one followed from here added. */
  const [added, setAdded] = useState<ReadonlyMap<number, number>>(new Map())
  const isNew = (hit: MediaCollectionHit): boolean => !above.has(hit.collectionId)
  if (query.data !== undefined && !query.data.some(isNew) && !query.isError) return null
  const lineOf = ({ collectionId, counts }: MediaCollectionHit): string => {
    const count = added.get(collectionId)
    return [
      t('media.collection.kind'),
      ...(counts === null ? [] : [t('media.collection.films', { count: counts.total })]),
      ...(count === undefined
        ? counts === null || counts.inLibrary === 0
          ? []
          : [t('media.collection.inLibrary', { count: counts.inLibrary })]
        : count === 0
          ? [t('media.collection.justFollowed')]
          : [t('media.collection.justAdded', { count })]),
    ].join(' · ')
  }
  const endOf = (hit: MediaCollectionHit): React.JSX.Element => {
    const { collectionId } = hit
    const busy = writes.pending.has(collectionId)
    if (hit.followed && !added.has(collectionId))
      return <StatusPill size="sm" status="online" label={t('media.catalogue.followedMark')} />
    return (
      <View style={styles.button}>
        <MediaOutlineButton
          {...(hit.followed ? {} : { icon: 'plus' })}
          label={t(
            busy
              ? 'media.catalogue.following'
              : hit.followed
                ? 'media.common.undo'
                : 'media.catalogue.follow',
          )}
          disabled={busy}
          testID={`media-follow-collection-${collectionId}`}
          onPress={() =>
            hit.followed
              ? writes.unfollow(hit, () => setAdded((all) => without(all, collectionId)))
              : writes.follow(hit, ({ total }) =>
                  setAdded((all) => new Map([...all, [collectionId, total]])),
                )
          }
        />
      </View>
    )
  }
  return (
    <View>
      <CatalogueHeading text={t('media.collection.toFollow')} />
      <CatalogueList query={query} failedTitle={t('media.search.failed')} shape={SEARCHED_SHAPE}>
        {(hits) =>
          hits
            .filter(isNew)
            .map((hit, index) => (
              <MediaCatalogueRow
                key={hit.collectionId}
                testID={`media-hit-collection-${hit.collectionId}`}
                first={index === 0}
                title={hit.name}
                line={lineOf(hit)}
                poster={{ uri: urls.resolve(hit.onlinePosterUrl), headersFor: urls.headersFor }}
                end={endOf(hit)}
              />
            ))
        }
      </CatalogueList>
    </View>
  )
}

const without = (all: ReadonlyMap<number, number>, id: number): ReadonlyMap<number, number> =>
  new Map([...all].filter(([key]) => key !== id))

const styles = StyleSheet.create({
  button: { flexShrink: 0 },
  none: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 17, paddingVertical: SPACING.sm },
})
