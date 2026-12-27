/**
 * MediaPosterShelf — a rail of posters with their titles, the shape every shelf but Continue has. A shelf
 * may say more of each: a line of its own under the title, a pill on where it stands, a check when watched.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { cardMenuProps } from '../media-card-menu.js'
import type { FollowPill } from '../media-catalogue.js'
import type { MediaItemSummary } from '../media-model.js'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaUrls } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import { CataloguePill } from './MediaCatalogueParts.js'
import { MediaPoster } from './MediaPoster.js'
import {
  MediaRail,
  MediaRailSkeleton,
  type MediaRailProps,
  type MediaRailSkeletonProps,
} from './MediaRail.js'

/** What a tile needs of its title. */
export type ShelfItem = Pick<MediaItemSummary, 'id' | 'title' | 'posterPath' | 'year'>

export interface MediaPosterShelfProps<T extends ShelfItem>
  extends Omit<MediaRailProps, 'children'> {
  readonly items: readonly T[]
  readonly tile: { readonly width: number; readonly height: number }
  readonly onOpen: (item: T) => void
  /** Opens the options of a title; without it the tiles offer none. */
  readonly onMenu?: (item: T) => void
  readonly badgeOf?: (item: T) => string | null
  /** The year under the title. */
  readonly showYear?: boolean
  /** A line under the title, in place of the year. */
  readonly lineOf?: (item: T) => string
  /** Where the title stands, under the lines. */
  readonly pillOf?: (item: T) => FollowPill
  /** The titles with a check on their picture. */
  readonly isWatched?: (item: T) => boolean
}

export function MediaPosterShelf<T extends ShelfItem>({
  items,
  tile,
  onOpen,
  onMenu,
  badgeOf,
  showYear = false,
  lineOf,
  pillOf,
  isWatched,
  ...rail
}: MediaPosterShelfProps<T>): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const urls = useMediaUrls()
  return (
    <MediaRail {...rail}>
      {items.map((item) => {
        const badge = badgeOf?.(item) ?? null
        const pill = pillOf?.(item)
        const line = lineOf?.(item) ?? (showYear ? (item.year?.toString() ?? '') : '')
        const words = [
          item.title,
          ...(lineOf === undefined || line === '' ? [] : [line]),
          ...(pill === undefined ? [] : [t(pill.key, pill.values)]),
        ]
        return (
          <Pressable
            key={item.id}
            style={[styles.tile, { width: tile.width }]}
            accessibilityRole="button"
            accessibilityLabel={words.join('. ')}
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
              {...(isWatched?.(item) === true
                ? { watchedLabel: t('media.collection.watched') }
                : {})}
            />
            <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={1}>
              {item.title}
            </Text>
            {line === '' ? null : (
              <Text style={[styles.sub, { color: colors.foregroundMuted }]} numberOfLines={1}>
                {line}
              </Text>
            )}
            {pill === undefined ? null : (
              <View style={styles.pill}>
                <CataloguePill pill={pill} />
              </View>
            )}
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
  pill: { alignItems: 'flex-start' },
})
