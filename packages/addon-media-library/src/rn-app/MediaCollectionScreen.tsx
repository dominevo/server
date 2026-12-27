/**
 * MediaCollectionScreen — a collection of films: how many of them are in the library, missing and still to
 * come, and each of them. An administrator follows it, all of it at once, stops it, or stops one film.
 *
 * What is shown is what the hub last read online: when that did not answer, the page says of which day
 * the list is, and that nothing followed is let go for it.
 */
import React, { useMemo } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  EmptyState,
  MenuRow,
  Icon,
  useConfirm,
  useKitIsAdmin,
  useKitTheme,
} from '@dominevo/viewer-kit'
import type { MediaCollection } from '@dominevo/types'
import {
  CatalogueListSkeleton,
  CatalogueNotice,
  usePhrases,
} from './components/MediaCatalogueParts.js'
import { collectionPoster, MediaPartRow, useCounted } from './components/MediaCollectionRow.js'
import {
  MediaFollowedCounts,
  MediaFollowedCountsSkeleton,
  MediaFollowedHero,
  MediaFollowedHeroSkeleton,
} from './components/MediaFollowedHead.js'
import { MediaFollowedLayout } from './components/MediaFollowedLayout.js'
import { MediaOutlineButton } from './components/MediaOutlineButton.js'
import { MediaErrorState } from './MediaErrorState.js'
import { useBottomInset } from './media-bottom-inset.js'
import { titleKey } from './media-catalogue.js'
import {
  besidesPhrases,
  collectionFacts,
  collectionPill,
  isCollectionGone,
  toAdd,
} from './media-collections.js'
import { useMediaFrame } from './media-frame.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useCatalogueWrites } from './use-catalogue.js'
import { useCollection, useCollectionWrites } from './use-collections.js'
import { useLatest } from './use-latest.js'
import { useMediaLanguage, useMediaUrls } from './use-media.js'
import { useMediaHeader } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

const FILMS_SHAPE = { poster: true } as const
const MENU_ICON = 18

export interface MediaCollectionScreenProps {
  readonly collectionId: number
}

export function MediaCollectionScreen({
  collectionId,
}: MediaCollectionScreenProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const { framed } = useMediaFrame()
  const bottomInset = useBottomInset(SPACING['2xl'])
  const query = useCollection(collectionId)
  const writes = useCollectionWrites()
  const collection = query.data
  const busy = writes.pending.has(collectionId)
  const refresh = useLatest((): void => {
    if (busy) return
    // a followed one is asked of the online database; another is read again as it is
    if (collection?.followed === true) writes.refresh(collection)
    else void query.refetch()
  })
  const isRead = collection !== undefined
  const refreshLabel = t('media.collection.refresh')
  const actions = useMemo(
    () =>
      isRead
        ? [
            {
              id: 'media-collection-refresh',
              icon: 'refresh',
              label: refreshLabel,
              onPress: refresh,
            },
          ]
        : [],
    [isRead, refreshLabel, refresh],
  )
  useMediaHeader({ form: 'inner', title: collection?.name ?? '', actions })
  const page = [styles.page, { backgroundColor: colors.background }]

  if (isCollectionGone(query.error))
    return (
      <View style={page}>
        <EmptyState
          icon="library"
          title={t('media.collection.notFound')}
          body={t('media.collection.notFoundBody')}
        />
      </View>
    )
  if (collection === undefined && query.isError)
    return (
      <View style={page}>
        <MediaErrorState
          title={t('media.collection.loadFailed')}
          onRetry={() => void query.refetch()}
        />
      </View>
    )
  const films = t('media.collection.filmsHeading')
  return (
    <View style={page}>
      {/* scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area) */}
      <ScrollView contentContainerStyle={{ paddingBottom: bottomInset }}>
        {collection === undefined ? (
          <MediaFollowedLayout
            framed={framed}
            head={
              <>
                <MediaFollowedHeroSkeleton roomy={framed} />
                <MediaFollowedCountsSkeleton />
              </>
            }
            list={<CatalogueListSkeleton {...FILMS_SHAPE} />}
            listTitle={films}
            listCount={null}
          />
        ) : (
          <MediaFollowedLayout
            framed={framed}
            head={<Head collection={collection} busy={busy} onRefresh={refresh} writes={writes} />}
            list={<Films collection={collection} />}
            listTitle={films}
            listCount={String(collection.counts.total)}
          />
        )}
      </ScrollView>
    </View>
  )
}

interface HeadProps {
  readonly collection: MediaCollection
  readonly busy: boolean
  readonly onRefresh: () => void
  readonly writes: ReturnType<typeof useCollectionWrites>
}

function Head({ collection, busy, onRefresh, writes }: HeadProps): React.JSX.Element {
  const t = useMediaT()
  const language = useMediaLanguage()
  const urls = useMediaUrls()
  const { colors } = useKitTheme()
  const { framed } = useMediaFrame()
  const isAdmin = useKitIsAdmin()
  const confirm = useConfirm()
  const say = usePhrases()
  const counted = useCounted()
  const { followed, gone, counts, followedByIt, name } = collection
  const besides = counted(besidesPhrases(counts))
  const line = [
    ...(besides === '' ? [] : [`${besides.charAt(0).toUpperCase()}${besides.slice(1)}.`]),
    ...(followed && !gone ? [t('media.collection.newOnes')] : []),
  ].join(' ')
  const checkedOn = new Date(collection.checkedAt).toLocaleDateString(language, {
    day: 'numeric',
    month: 'long',
  })
  const count = toAdd(collection)

  const stop = async (): Promise<void> => {
    const sure = await confirm({
      title: t('media.catalogue.unfollowTitle', { title: name }),
      message:
        followedByIt === 0
          ? t('media.collection.stopMessageNone')
          : t('media.collection.stopMessage', { count: followedByIt }),
      confirmLabel: t('media.catalogue.unfollow'),
      cancelLabel: t('media.common.cancel'),
      destructive: true,
    })
    if (sure) writes.unfollow(collection)
  }

  return (
    <>
      <MediaFollowedHero
        roomy={framed}
        title={name}
        facts={say(collectionFacts(collection))}
        pill={collectionPill(collection)}
        line={line}
        poster={{ uri: urls.resolve(collectionPoster(collection)), headersFor: urls.headersFor }}
      />
      {gone ? (
        <CatalogueNotice testID="media-collection-gone" text={t('media.collection.gone')} />
      ) : collection.unanswered ? (
        <CatalogueNotice
          testID="media-collection-unanswered"
          text={t(
            followed ? 'media.collection.unansweredFollowed' : 'media.collection.unanswered',
            { date: checkedOn },
          )}
          busy={busy}
          onRetry={onRefresh}
        />
      ) : null}
      {collection.departed.map(({ tmdbId, title }) => (
        <CatalogueNotice
          key={tmdbId}
          testID={`media-collection-departed-${tmdbId}`}
          text={t('media.collection.departed', { title })}
        />
      ))}
      <MediaFollowedCounts
        held={counts.inLibrary}
        missing={counts.missing}
        coming={counts.upcoming}
      />
      {!isAdmin ? null : followed ? (
        <View
          style={[styles.actions, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <MenuRow
            destructive
            disabled={busy}
            leading={<Icon name="x" size={MENU_ICON} color={colors.danger} />}
            label={t('media.collection.stopAll')}
            testID="media-collection-stop"
            onPress={() => void stop()}
          />
        </View>
      ) : (
        <View style={styles.follow}>
          <MediaOutlineButton
            icon="plus"
            busy={busy}
            label={t('media.collection.follow')}
            testID="media-collection-follow"
            onPress={() => writes.follow(collection)}
          />
          <Text style={[styles.note, { color: colors.foregroundMuted }]}>
            {count === 0
              ? t('media.collection.followHintNone')
              : t('media.collection.followHint', { count })}
          </Text>
        </View>
      )}
    </>
  )
}

function Films({ collection }: { readonly collection: MediaCollection }): React.JSX.Element {
  const t = useMediaT()
  const language = useMediaLanguage()
  const { colors } = useKitTheme()
  const isAdmin = useKitIsAdmin()
  const writes = useCatalogueWrites()
  const clock = { now: Date.now(), language }
  // the films of one nobody follows are followed with it, all at once
  const canChoose = isAdmin && collection.followed
  return (
    <View style={styles.films} testID="media-collection-films">
      {collection.parts.map((part, index) => {
        const { tmdbId, title, followId } = part
        const movie = { kind: 'movie', tmdbId, title } as const
        return (
          <MediaPartRow
            key={tmdbId}
            part={part}
            clock={clock}
            first={index === 0}
            busy={writes.pending.has(titleKey('movie', tmdbId))}
            {...(canChoose
              ? {
                  onFollow: () => writes.follow(movie),
                  ...(followId === null
                    ? {}
                    : { onUnfollow: () => writes.unfollow({ ...movie, id: followId }) }),
                }
              : {})}
          />
        )
      })}
      <Text style={[styles.note, styles.foot, { color: colors.foregroundMuted }]}>
        {t(isAdmin ? 'media.collection.footAdmin' : 'media.collection.foot')}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  actions: { borderWidth: 1, borderRadius: RADIUS.xl, paddingVertical: SPACING.sm },
  follow: { gap: SPACING.md },
  films: { paddingTop: SPACING.md },
  note: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 18 },
  foot: { paddingTop: SPACING.lg },
})
