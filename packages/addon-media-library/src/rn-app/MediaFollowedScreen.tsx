/**
 * MediaFollowedScreen — a title the household follows: what is known of it, its page in the library
 * when it is there, the season it is followed from, the way to stop following it, and for a series
 * its episodes season by season. On a computer the episodes stand in a card of their own beside it.
 *
 * The title and its episodes are two reads: when the episodes cannot be read, what can be done with
 * the title is still there. Nothing here promises a file.
 */
import React, { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { EmptyState, useConfirm, useKitTheme } from '@dominevo/viewer-kit'
import type { Followed } from '@dominevo/types'
import { CatalogueCard } from './components/MediaCatalogueFrame.js'
import {
  CatalogueAdminOnly,
  CatalogueListSkeleton,
  CatalogueNotice,
  useSentence,
  usePhrases,
} from './components/MediaCatalogueParts.js'
import {
  MediaFollowedActions,
  MediaFollowedCounts,
  MediaFollowedCountsSkeleton,
  MediaFollowedHero,
  MediaFollowedHeroSkeleton,
} from './components/MediaFollowedHead.js'
import { MediaFollowedSeasons } from './components/MediaFollowedSeasons.js'
import { MediaSeasonSheet, useSeasonLabel } from './components/MediaSeasonSheet.js'
import { MediaSkeleton } from './components/MediaSkeleton.js'
import { MediaErrorState } from './MediaErrorState.js'
import { useBottomInset } from './media-bottom-inset.js'
import {
  followedPill,
  isForbidden,
  nextIsInCalendar,
  titleKey,
  type TitleKind,
} from './media-catalogue.js'
import {
  followedEpisodes,
  followedFacts,
  followedStatus,
  seasonChoices,
  type FollowedEpisodes,
} from './media-followed.js'
import { useMediaFrame } from './media-frame.js'
import { moviePath, seriesPath } from './media-routes.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import {
  useCatalogueWrites,
  useFollowCalendar,
  useFollowed,
  useFollowEpisodes,
} from './use-catalogue.js'
import { useMediaLanguage, useMediaUrls } from './use-media.js'
import { useMediaHeader, useMediaNav } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

/** The seasons on their way: a heading, then its episodes. */
const EPISODES_SHAPE = { headingEvery: 5 } as const

export interface MediaFollowedScreenProps {
  readonly kind: TitleKind
  readonly tmdbId: number
}

export function MediaFollowedScreen({ kind, tmdbId }: MediaFollowedScreenProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const { framed } = useMediaFrame()
  const nav = useMediaNav()
  const list = useFollowed(true)
  /** Let go here: it stays on the page until the page is left, though no list names it any more. */
  const [released, setReleased] = useState<Followed | null>(null)
  const key = titleKey(kind, tmdbId)
  const entry =
    list.data?.find((one) => titleKey(one.kind, one.tmdbId) === key) ??
    (released !== null && titleKey(released.kind, released.tmdbId) === key ? released : null)
  useMediaHeader({ form: 'inner', title: entry?.title ?? '' })
  const page = [styles.page, { backgroundColor: colors.background }]
  if (entry !== null)
    return <Title key={entry.id} entry={entry} onReleasing={setReleased} onReleased={nav.back} />
  if (isForbidden(list.error))
    return (
      <View style={page}>
        <CatalogueAdminOnly />
      </View>
    )
  if (list.isError)
    return (
      <View style={page}>
        <MediaErrorState
          title={t('media.catalogue.followedFailed')}
          onRetry={() => void list.refetch()}
        />
      </View>
    )
  if (list.data !== undefined)
    return (
      <View style={page}>
        <EmptyState
          icon="library"
          title={t('media.catalogue.notFollowed')}
          body={t('media.catalogue.notFollowedBody')}
        />
      </View>
    )
  return (
    <View style={page}>
      <Layout
        framed={framed}
        head={
          <>
            <MediaFollowedHeroSkeleton roomy={framed} />
            {kind === 'series' ? <MediaFollowedCountsSkeleton /> : null}
            <MediaSkeleton style={styles.actionsShadow} />
          </>
        }
        episodes={kind === 'series' ? <CatalogueListSkeleton {...EPISODES_SHAPE} /> : null}
        episodesCount={null}
      />
    </View>
  )
}

interface TitleProps {
  readonly entry: Followed
  /** The title being let go; `null` when the hub did not confirm it: the list is then the only word. */
  readonly onReleasing: (entry: Followed | null) => void
  /** The hub said it is not followed any more. */
  readonly onReleased: () => void
}

function Title({ entry, onReleasing, onReleased }: TitleProps): React.JSX.Element {
  const t = useMediaT()
  const language = useMediaLanguage()
  const urls = useMediaUrls()
  const { colors } = useKitTheme()
  const { framed } = useMediaFrame()
  const nav = useMediaNav()
  const confirm = useConfirm()
  const say = usePhrases()
  const sentence = useSentence()
  const seasonLabel = useSeasonLabel()
  const bottomInset = useBottomInset(SPACING['2xl'])
  const [choosing, setChoosing] = useState(false)
  const calendar = useFollowCalendar(true)
  const unread = entry.catalogRefreshedAt === null
  const query = useFollowEpisodes(entry.kind === 'series' && !unread ? entry.id : null)
  const writes = useCatalogueWrites()
  const now = Date.now()
  const from = entry.kind === 'series' ? entry.fromSeason : 1
  const episodes = query.data === undefined ? null : followedEpisodes(query.data, from, now)
  const choices = seasonChoices(entry)
  const { libraryItemId } = entry

  const unfollow = async (): Promise<void> => {
    const sure = await confirm({
      title: t('media.catalogue.unfollowTitle', { title: entry.title }),
      message: t('media.catalogue.unfollowMessage'),
      confirmLabel: t('media.catalogue.unfollow'),
      cancelLabel: t('media.common.cancel'),
      destructive: true,
    })
    if (!sure) return
    onReleasing(entry)
    writes.unfollow(entry, { onDone: onReleased, onFailed: () => onReleasing(null) })
  }

  const head = (
    <>
      <MediaFollowedHero
        roomy={framed}
        title={entry.title}
        facts={say(followedFacts(entry))}
        pill={followedPill(entry, now)}
        line={sentence(followedStatus(entry, calendar.data ?? null, { now, language }))}
        poster={{
          uri: urls.resolve(entry.posterPath ?? entry.onlinePosterUrl ?? null),
          headersFor: urls.headersFor,
        }}
      />
      {calendar.isError && calendar.data === undefined && nextIsInCalendar(entry) ? (
        <CatalogueNotice
          testID="media-followed-next-unread"
          text={t('media.catalogue.nextEpisodeUnread')}
          onRetry={() => void calendar.refetch()}
        />
      ) : null}
      {entry.kind === 'movie' || unread ? null : episodes !== null ? (
        <MediaFollowedCounts
          held={episodes.held}
          missing={episodes.missing}
          coming={episodes.coming}
        />
      ) : query.isError ? null : (
        <MediaFollowedCountsSkeleton />
      )}
      <MediaFollowedActions
        busy={writes.pending.has(titleKey(entry.kind, entry.tmdbId))}
        {...(libraryItemId === null
          ? {}
          : {
              onOpen: () =>
                nav.open(
                  entry.kind === 'series' ? seriesPath(libraryItemId) : moviePath(libraryItemId),
                ),
            })}
        {...(choices.length === 0
          ? {}
          : { seasons: { label: seasonLabel(from), onPress: () => setChoosing(true) } })}
        onUnfollow={() => void unfollow()}
      />
      <Text style={[styles.note, { color: colors.foregroundMuted }]}>
        {t('media.catalogue.followHint')}
      </Text>
    </>
  )
  const below =
    entry.kind === 'movie' ? null : unread ? (
      <EmptyState
        icon="clock"
        title={t('media.catalogue.notReadYet')}
        body={t('media.catalogue.notReadYetBody')}
      />
    ) : episodes !== null ? (
      <MediaFollowedSeasons episodes={episodes} now={now} roomy={framed} />
    ) : query.isError ? (
      <MediaErrorState
        title={t('media.catalogue.episodesFailed')}
        body={t('media.catalogue.episodesFailedBody')}
        onRetry={() => void query.refetch()}
      />
    ) : (
      <CatalogueListSkeleton {...EPISODES_SHAPE} />
    )

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      {/* scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area) */}
      <ScrollView contentContainerStyle={{ paddingBottom: bottomInset }}>
        <Layout
          framed={framed}
          head={head}
          episodes={below}
          episodesCount={episodes === null ? null : say(episodesCount(episodes))}
        />
      </ScrollView>
      <MediaSeasonSheet
        visible={choosing}
        seasons={choices}
        from={from}
        onPick={(season) => writes.follow(entry, season)}
        onClose={() => setChoosing(false)}
      />
    </View>
  )
}

const episodesCount = ({
  held,
  missing,
  coming,
}: FollowedEpisodes): Parameters<ReturnType<typeof usePhrases>>[0] => [
  { key: 'media.catalogue.episodesOut', values: { count: held + missing } },
  ...(coming === 0 ? [] : [{ key: 'media.catalogue.episodesAhead', values: { count: coming } }]),
]

interface LayoutProps {
  readonly framed: boolean
  readonly head: React.ReactNode
  /** `null` for a movie. */
  readonly episodes: React.ReactNode
  readonly episodesCount: string | null
}

function Layout({ framed, head, episodes, episodesCount: count }: LayoutProps): React.JSX.Element {
  const t = useMediaT()
  if (!framed)
    return (
      <View style={styles.content}>
        <View style={styles.head}>{head}</View>
        {episodes}
      </View>
    )
  return (
    <View style={styles.columns}>
      <View style={styles.aside}>
        <CatalogueCard>
          <View style={styles.head}>{head}</View>
        </CatalogueCard>
      </View>
      {episodes === null ? null : (
        <CatalogueCard column title={t('media.catalogue.episodes')} count={count}>
          {episodes}
        </CatalogueCard>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.lg },
  columns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING['2xl'],
    paddingHorizontal: SPACING['2xl'],
    paddingTop: SPACING.md,
  },
  aside: { width: 420 },
  head: { gap: SPACING.lg },
  actionsShadow: { height: 128 },
  note: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 18 },
})
