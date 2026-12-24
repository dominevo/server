/**
 * MediaPosterGrid — a virtualised grid of posters with titles, used by the
 * Series and Movies sections and by search. A tap opens the item (a series page,
 * or the player for a movie).
 */
import React from 'react'
import { FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { cardMenuProps } from './media-card-menu.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { MediaPoster } from './components/MediaPoster.js'
import { gridLayout, GRID_GAP } from './media-grid.js'
import { progressFraction } from './media-progress.js'
import { itemPath } from './media-routes.js'
import {
  ALBUM_WATCH_ACTIONS,
  singleOutcome,
  watchActions,
  watchMenuShape,
} from './media-watched.js'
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
}

export function MediaPosterGrid({
  items,
  bottomInset,
  footer,
}: MediaPosterGridProps): React.JSX.Element {
  const { width } = useWindowDimensions()
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const urls = useMediaUrls()
  const watchMenu = useWatchMenu()
  const t = useMediaT()
  const gridActions = (item: MediaItemSummary): WatchMenuRequest['actions'] => {
    const shape = watchMenuShape(item.kind)
    if (shape === 'series') return watchMenu.seriesActions(item.id)
    if (shape === 'album') return ALBUM_WATCH_ACTIONS
    return watchActions(item.progress?.watched === true ? 1 : 0, 1)
  }
  const bottomPadding = useBottomInset(bottomInset)
  const { columns, tileWidth } = gridLayout(width, SCREEN_GUTTER)
  const tileHeight = Math.round(tileWidth * 1.5)
  return (
    <>
      {/* scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area) */}
      <FlatList
        key={columns}
        data={items}
        numColumns={columns}
        keyExtractor={(item) => item.id}
        columnWrapperStyle={{ gap: GRID_GAP }}
        contentContainerStyle={[styles.content, { paddingBottom: bottomPadding }]}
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
    </>
  )
}

function Separator(): React.JSX.Element {
  return <View style={styles.separator} />
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.lg },
  separator: { height: SPACING.xl },
  name: { fontSize: 13, fontWeight: TYPOGRAPHY.weight.medium },
  sub: { fontSize: TYPOGRAPHY.size.sm },
})
