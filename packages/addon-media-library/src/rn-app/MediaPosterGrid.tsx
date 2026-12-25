/**
 * MediaPosterGrid — a virtualised grid of posters with titles, used by the
 * Series and Movies sections and by search. A tap opens the item (a series page,
 * or the player for a movie).
 */
import React, { useEffect, useRef, useState } from 'react'
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  type FlatListHandle,
  type LayoutChangeEvent,
  useWindowDimensions,
} from 'react-native'
import { useMediaFrame } from './media-frame.js'
import { cardMenuProps } from './media-card-menu.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { MediaPoster } from './components/MediaPoster.js'
import {
  MediaSkeleton,
  MediaSkeletonText,
  fillCount,
  skeletonKeys,
} from './components/MediaSkeleton.js'
import { gridLayout, GRID_GAP } from './media-grid.js'
import { isWatched } from './media-home.js'
import { progressFraction } from './media-progress.js'
import { itemPath } from './media-routes.js'
import {
  ALBUM_WATCH_ACTIONS,
  singleOutcome,
  watchActions,
  watchMenuShape,
} from './media-watched.js'
import { watchlistRefFor } from './media-watchlist.js'
import { useWatchMenu, type WatchMenuRequest } from './use-watch-menu.js'
import type { MediaItemSummary } from './media-model.js'
import { useMediaUrls } from './use-media.js'
import { haptics, useKitTheme } from '@dominevo/viewer-kit'
import { useBottomInset } from './media-bottom-inset.js'
import { useMediaNav } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

export interface MediaPosterGridProps {
  readonly items: readonly MediaItemSummary[]
  /** Bottom padding the page needs under its last row, before the shell's bar inset. */
  readonly bottomInset: number
  /** Drawn under the last row, inside the same scroll. */
  readonly footer?: React.ReactNode
  /** Drawn above the first row, inside the same scroll. */
  readonly header?: React.ReactNode
  /** The list came near its end: the caller reads the next page. */
  readonly onEndReached?: () => void
  /**
   * The width to lay out for before the grid measured itself, when it is not the whole window
   * (a column beside it). The measured width replaces it: the shell's own rail is not ours to know.
   */
  readonly width?: number
  /** The narrowest tile; the kit of a phone by default. */
  readonly minTile?: number
  /** Room kept free on the right of the rows (a letter rail over the list). */
  readonly rightInset?: number
  /**
   * Names the list being shown. When it changes the list is another one (a new order, filter or
   * starting letter) and is put at its top; while it stays the same — a next page, a refresh, a
   * return from a title — the list is left where the person scrolled it.
   */
  readonly listKey?: string
  /** The rows are the person's My list: a watched title is marked, and the menu takes one off. */
  readonly myList?: boolean
  readonly testID?: string
}

/** How far from the end, in screens, the next page is asked for. */
const END_REACHED_THRESHOLD = 1.5

export function MediaPosterGrid({
  items,
  bottomInset,
  footer,
  header,
  onEndReached,
  width: givenWidth,
  minTile,
  rightInset = 0,
  listKey,
  myList = false,
  testID,
}: MediaPosterGridProps): React.JSX.Element {
  const listRef = useRef<FlatListHandle>(null)
  const shownKey = useRef(listKey)
  useEffect(() => {
    if (shownKey.current === listKey) return
    shownKey.current = listKey
    listRef.current?.scrollToOffset({ offset: 0, animated: false })
  }, [listKey])
  const { contentWidth } = useMediaFrame()
  const [measured, setMeasured] = useState<number | null>(null)
  const width = (measured ?? givenWidth ?? contentWidth) - rightInset
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const urls = useMediaUrls()
  const watchMenu = useWatchMenu()
  const t = useMediaT()
  const gridActions = (item: MediaItemSummary): WatchMenuRequest['actions'] => {
    const shape = watchMenuShape(item.kind)
    if (shape === 'series') return watchMenu.seriesActions(item.id)
    if (shape === 'album') return ALBUM_WATCH_ACTIONS
    return watchActions(isWatched(item) ? 1 : 0, 1)
  }
  const bottomPadding = useBottomInset(bottomInset)
  const { columns, tileWidth } = gridLayout(width, SCREEN_GUTTER, minTile)
  const tileHeight = Math.round(tileWidth * 1.5)
  return (
    <View
      style={styles.frame}
      onLayout={(e: LayoutChangeEvent) => {
        const next = Math.round(e.nativeEvent.layout.width)
        if (next > 0) setMeasured(next)
      }}
    >
      {/* scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area) */}
      <FlatList
        ref={listRef}
        key={columns}
        data={items}
        numColumns={columns}
        keyExtractor={(item) => item.id}
        columnWrapperStyle={{ gap: GRID_GAP }}
        testID={testID}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: bottomPadding, paddingRight: SCREEN_GUTTER + rightInset },
        ]}
        onEndReached={onEndReached}
        onEndReachedThreshold={END_REACHED_THRESHOLD}
        ListHeaderComponent={header}
        renderItem={({ item }) => (
          <Pressable
            style={{ width: tileWidth, gap: SPACING.md }}
            accessibilityRole="button"
            accessibilityLabel={item.title}
            onPress={() => {
              haptics.tap()
              nav.open(itemPath(item))
            }}
            {...cardMenuProps(
              () =>
                watchMenu.open({
                  title: item.title,
                  actions: gridActions(item),
                  run: async (watched) => singleOutcome(await watchMenu.markItem(item.id, watched)),
                  ...(myList ? { watchlist: watchlistRefFor(item, undefined) } : {}),
                }),
              t('media.common.options'),
            )}
          >
            <MediaPoster
              uri={urls.resolve(item.posterPath)}
              headersFor={urls.headersFor}
              width={tileWidth}
              height={tileHeight}
              progress={
                item.kind === 'series' ? 0 : progressFraction(item.progress, item.durationMs)
              }
              {...(myList && isWatched(item) ? { watchedLabel: t('media.movie.watched') } : {})}
            />
            <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={2}>
              {item.title}
            </Text>
            {item.year !== null ? (
              <Text style={[styles.sub, { color: colors.foregroundMuted }]}>{item.year}</Text>
            ) : null}
          </Pressable>
        )}
        ItemSeparatorComponent={Separator}
        ListFooterComponent={footer}
      />
      {watchMenu.sheet}
    </View>
  )
}

function Separator(): React.JSX.Element {
  return <View style={styles.separator} />
}

export interface MediaPosterGridSkeletonProps {
  readonly width?: number
  readonly minTile?: number
  readonly rightInset?: number
  /** Drawn above the first row, where the grid has its own. */
  readonly header?: React.ReactNode
  readonly testID?: string
}

/** The grid on its way: the same columns, down to the foot of the page. */
export function MediaPosterGridSkeleton({
  width: givenWidth,
  minTile,
  rightInset = 0,
  header,
  testID,
}: MediaPosterGridSkeletonProps): React.JSX.Element {
  const { contentWidth } = useMediaFrame()
  const { height } = useWindowDimensions()
  const width = (givenWidth ?? contentWidth) - rightInset
  const { columns, tileWidth } = gridLayout(width, SCREEN_GUTTER, minTile)
  const tile = { width: tileWidth, height: Math.round(tileWidth * 1.5) }
  return (
    <View style={[styles.frame, styles.content, styles.shadows]} testID={testID}>
      {header}
      {skeletonKeys(fillCount(height, tile.height)).map((row) => (
        <View key={row} style={styles.shadowRow}>
          {skeletonKeys(columns).map((column) => (
            <View key={column} style={{ width: tileWidth, gap: SPACING.md }}>
              <MediaSkeleton style={tile} />
              <MediaSkeletonText style={styles.name} width="80%" />
              <MediaSkeletonText style={styles.sub} width="35%" />
            </View>
          ))}
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  frame: { flex: 1 },
  content: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.lg },
  shadows: { overflow: 'hidden' },
  shadowRow: {
    flexDirection: 'row',
    flexShrink: 0,
    gap: GRID_GAP,
    paddingBottom: SPACING.xl,
  },
  separator: { height: SPACING.xl },
  name: { fontSize: 13, fontWeight: TYPOGRAPHY.weight.medium },
  sub: { fontSize: TYPOGRAPHY.size.sm },
})
