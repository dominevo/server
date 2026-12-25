/** MediaPosterShelf — a rail of posters with their titles, the shape every shelf but Continue has. */
import React from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { cardMenuProps } from '../media-card-menu.js'
import type { MediaItemSummary } from '../media-model.js'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaUrls } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import { MediaPoster } from './MediaPoster.js'
import {
  MediaRail,
  MediaRailSkeleton,
  type MediaRailProps,
  type MediaRailSkeletonProps,
} from './MediaRail.js'

export interface MediaPosterShelfProps<T extends MediaItemSummary>
  extends Omit<MediaRailProps, 'children'> {
  readonly items: readonly T[]
  readonly tile: { readonly width: number; readonly height: number }
  readonly onOpen: (item: T) => void
  /** Opens the options of a title; without it the tiles offer none. */
  readonly onMenu?: (item: T) => void
  readonly badgeOf?: (item: T) => string | null
  /** The year under the title. */
  readonly showYear?: boolean
}

export function MediaPosterShelf<T extends MediaItemSummary>({
  items,
  tile,
  onOpen,
  onMenu,
  badgeOf,
  showYear = false,
  ...rail
}: MediaPosterShelfProps<T>): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const urls = useMediaUrls()
  return (
    <MediaRail {...rail}>
      {items.map((item) => {
        const badge = badgeOf?.(item) ?? null
        return (
          <Pressable
            key={item.id}
            style={[styles.tile, { width: tile.width }]}
            accessibilityRole="button"
            accessibilityLabel={item.title}
            onPress={() => onOpen(item)}
            {...(onMenu !== undefined
              ? cardMenuProps(() => onMenu(item), t('media.common.options'))
              : {})}
          >
            <MediaPoster
              uri={urls.resolve(item.posterPath)}
              headersFor={urls.headersFor}
              width={tile.width}
              height={tile.height}
              {...(badge !== null ? { badge } : {})}
            />
            <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={1}>
              {item.title}
            </Text>
            {showYear && item.year !== null ? (
              <Text style={[styles.sub, { color: colors.foregroundMuted }]}>{item.year}</Text>
            ) : null}
          </Pressable>
        )
      })}
    </MediaRail>
  )
}

/** A shelf of posters on its way. */
export function MediaPosterShelfSkeleton(
  props: Omit<MediaRailSkeletonProps, 'lines'>,
): React.JSX.Element {
  return <MediaRailSkeleton {...props} lines={[styles.name]} />
}

const styles = StyleSheet.create({
  tile: { gap: SPACING.md },
  name: { fontSize: 13, fontWeight: TYPOGRAPHY.weight.medium },
  sub: { fontSize: TYPOGRAPHY.size.sm },
})
