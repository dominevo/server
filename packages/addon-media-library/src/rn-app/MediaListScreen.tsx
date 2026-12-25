/**
 * MediaListScreen — the full list behind a shelf of the home ("See all"). My list is the person's
 * own, in the order they added; the others are the browse list opened on the shelf's filters.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { MediaBrowseScreen } from './MediaBrowseScreen.js'
import { MediaErrorState } from './MediaErrorState.js'
import { MediaPosterGrid, MediaPosterGridSkeleton } from './MediaPosterGrid.js'
import { MediaNothingHere } from './components/MediaNothingHere.js'
import { MediaSkeleton, MediaSkeletonText } from './components/MediaSkeleton.js'
import { isUnreadableLimit } from './media-age.js'
import { countLine } from './media-browse-labels.js'
import { GRID_MIN_TILE_WIDE } from './media-grid.js'
import { LIST_TITLE_KEY, listPreset } from './media-home.js'
import type { MediaListId } from './media-routes.js'
import { SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useMediaDevice } from './use-media-device.js'
import { useMyList } from './use-media-home.js'
import { useMediaHeader } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

export interface MediaListScreenProps {
  readonly list: MediaListId
  /** With `comedies`: the genre as the library spells it. */
  readonly genre?: string
}

export function MediaListScreen({ list, genre }: MediaListScreenProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  useMediaHeader({ form: 'inner', title: t(LIST_TITLE_KEY[list]) })
  const preset = listPreset({ id: list, ...(genre !== undefined ? { genre } : {}) })
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      {preset === null ? (
        <MyList />
      ) : (
        <MediaBrowseScreen section={preset.section} preset={preset.choice} scope={preset.scope} />
      )}
    </View>
  )
}

function MyList(): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const { computer } = useMediaDevice()
  const pages = useMyList()
  const first = pages.data?.pages[0]
  if (first === undefined) {
    if (pages.isError) {
      return (
        <MediaErrorState
          title={t(
            isUnreadableLimit(pages.error) ? 'media.age.mineUnreadable' : 'media.browse.loadFailed',
          )}
          onRetry={() => void pages.refetch()}
        />
      )
    }
    return (
      <MediaPosterGridSkeleton
        testID="media-list-pending"
        {...(computer ? { minTile: GRID_MIN_TILE_WIDE } : {})}
        header={
          <View style={styles.bar}>
            <MediaSkeletonText style={styles.count} width={110} />
            <MediaSkeletonText style={styles.count} width={130} />
          </View>
        }
      />
    )
  }
  if (first.total === 0) {
    return <MediaNothingHere title={t('media.watchlist.empty')} />
  }
  // A title taken off or put on between two pages moves the rows: one read twice is shown once.
  const items = [
    ...new Map(
      (pages.data?.pages ?? []).flatMap((page) => page.items).map((item) => [item.id, item]),
    ).values(),
  ]
  const more = (): void => {
    if (pages.hasNextPage && !pages.isFetchingNextPage && !pages.isFetchNextPageError) {
      void pages.fetchNextPage()
    }
  }
  return (
    <MediaPosterGrid
      myList
      items={items}
      bottomInset={SPACING['2xl']}
      onEndReached={more}
      testID="media-my-list"
      {...(computer ? { minTile: GRID_MIN_TILE_WIDE } : {})}
      header={
        <View style={styles.bar}>
          <Text style={[styles.count, { color: colors.foregroundMuted }]}>
            {countLine(t, 'titles', first.total, first.total)}
          </Text>
          <Text style={[styles.count, { color: colors.foreground }]}>
            {t('media.watchlist.order')}
          </Text>
        </View>
      }
      footer={
        pages.isFetchNextPageError ? (
          <View style={styles.more}>
            <MediaErrorState
              title={t('media.browse.moreFailed')}
              onRetry={() => void pages.fetchNextPage()}
            />
          </View>
        ) : pages.isFetchingNextPage ? (
          <View style={styles.more}>
            <MediaSkeleton style={styles.moreSkeleton} />
          </View>
        ) : undefined
      }
    />
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.lg,
    paddingBottom: SPACING.lg,
  },
  count: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  more: { paddingTop: SPACING.xl },
  moreSkeleton: { height: 48 },
})
