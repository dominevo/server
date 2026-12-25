/**
 * MediaCatalogueFollowed — the titles the household follows, each with what it lacks and what comes next,
 * all of them or only the ones with something missing; and, while
 * there is a text in the search field, the titles found online to follow instead.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { EmptyState, StatusPill } from '@dominevo/viewer-kit'
import type { Followed, FollowCalendarItem } from '@dominevo/types'
import {
  followedLine,
  followedPill,
  lacksSomething,
  refusalOf,
  titleKey,
  type CatalogueHit,
  type TitleKind,
} from '../media-catalogue.js'
import { useTitleHits, type CatalogueWrites } from '../use-catalogue.js'
import { useMediaLanguage, useMediaUrls } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import {
  CatalogueHeading,
  CatalogueList,
  CataloguePill,
  usePhrases,
  type ListQuery,
} from './MediaCatalogueParts.js'
import { MediaCatalogueRow } from './MediaCatalogueRow.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'

export interface MediaCatalogueFollowedProps {
  readonly query: ListQuery<Followed>
  /** What comes out next; `null` while it is not known. */
  readonly calendar: readonly FollowCalendarItem[] | null
  /** Only the titles with something missing. */
  readonly onlyMissing: boolean
  readonly onShowAll: () => void
  readonly writes: CatalogueWrites
  readonly onOpen: (entry: Followed) => void
}

export function MediaCatalogueFollowed({
  query,
  calendar,
  onlyMissing,
  onShowAll,
  writes,
  onOpen,
}: MediaCatalogueFollowedProps): React.JSX.Element {
  const t = useMediaT()
  const language = useMediaLanguage()
  const urls = useMediaUrls()
  const say = usePhrases()
  const now = Date.now()
  return (
    <CatalogueList
      query={query}
      failedTitle={t('media.catalogue.followedFailed')}
      shape={{ poster: true }}
    >
      {(all) => {
        if (all.length === 0)
          return (
            <EmptyState
              icon="library"
              title={t('media.catalogue.empty')}
              body={t('media.catalogue.emptyBody')}
            />
          )
        const rows = onlyMissing ? all.filter((entry) => lacksSomething(entry, now)) : all
        if (rows.length === 0)
          return (
            <EmptyState
              icon="check"
              title={t('media.catalogue.nothingMissing')}
              // a title never read online may lack something: then this is not said
              {...(all.some((entry) => entry.catalogRefreshedAt === null)
                ? {}
                : { body: t('media.catalogue.nothingMissingBody') })}
              action={{ label: t('media.catalogue.showAllTitles'), onPress: onShowAll }}
            />
          )
        return rows.map((entry, index) => {
          const key = titleKey(entry.kind, entry.tmdbId)
          return (
            <MediaCatalogueRow
              key={key}
              testID={`media-followed-${key}`}
              first={index === 0}
              title={entry.title}
              line={say(followedLine(entry, calendar, { now, language }))}
              poster={{
                uri: urls.resolve(entry.posterPath ?? entry.onlinePosterUrl ?? null),
                headersFor: urls.headersFor,
              }}
              busy={writes.pending.has(key)}
              end={<CataloguePill pill={followedPill(entry, now)} />}
              onPress={() => onOpen(entry)}
            />
          )
        })
      }}
    </CatalogueList>
  )
}

export interface MediaCatalogueHitsProps {
  readonly term: string
  /** What is followed, when it is known: the later word on a title found before it was followed. */
  readonly followed: readonly Followed[] | undefined
  readonly writes: CatalogueWrites
}

export function MediaCatalogueHits(props: MediaCatalogueHitsProps): React.JSX.Element {
  const t = useMediaT()
  const series = useTitleHits('series', props.term)
  const movies = useTitleHits('movie', props.term)
  // Without a key for the online database both searches are refused for the same reason: said once.
  if (refusalOf(series.error) === 'not-configured' || refusalOf(movies.error) === 'not-configured')
    return <EmptyState icon="search" title={t('media.catalogue.notConfigured')} />
  if (series.data?.length === 0 && movies.data?.length === 0)
    return <EmptyState icon="search" title={t('media.search.none', { query: props.term })} />
  return (
    <View testID="media-catalogue-hits">
      <HitGroup {...props} kind="series" query={series} />
      <HitGroup {...props} kind="movie" query={movies} />
    </View>
  )
}

interface HitGroupProps extends MediaCatalogueHitsProps {
  readonly kind: TitleKind
  readonly query: ListQuery<CatalogueHit>
}

const HIT_WORDS = {
  series: { heading: 'media.nav.series', kind: 'media.catalogue.kindSeries' },
  movie: { heading: 'media.nav.movies', kind: 'media.catalogue.kindMovie' },
} as const

/** The two groups of a search share the page. */
const HIT_GROUP_SHARE = 0.5

function HitGroup({ kind, query, followed, writes }: HitGroupProps): React.JSX.Element | null {
  const t = useMediaT()
  const urls = useMediaUrls()
  if (query.data?.length === 0 && !query.isError) return null
  const known =
    followed === undefined
      ? null
      : new Set(followed.map((entry) => titleKey(entry.kind, entry.tmdbId)))
  return (
    <View>
      <CatalogueHeading text={t(HIT_WORDS[kind].heading)} />
      <CatalogueList
        query={query}
        failedTitle={t('media.search.failed')}
        shape={{ poster: true, share: HIT_GROUP_SHARE }}
      >
        {(hits) =>
          hits.map((hit, index) => {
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

const styles = StyleSheet.create({
  button: { flexShrink: 0 },
})
