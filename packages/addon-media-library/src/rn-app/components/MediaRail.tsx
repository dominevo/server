/**
 * MediaRail — a titled horizontal shelf. The shelf scrolls sideways inside the page gutter; its
 * title is a header for assistive tech, with how many titles the whole list holds when the hub
 * said it and the way to that list.
 */
import React from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View, type TextStyle } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaFrame } from '../media-frame.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'
import { MediaSkeleton, MediaSkeletonText, fillCount, skeletonKeys } from './MediaSkeleton.js'

export interface MediaRailProps {
  readonly title: string
  readonly children: React.ReactNode
  /** How many titles the whole list holds. */
  readonly count?: number
  /** A line under the title ("3 of 7 in the library"). */
  readonly note?: string
  /** Opens the whole list. */
  readonly onSeeAll?: () => void
  /** The space kept on both sides; the page gutter unless the shelf sits inside a padded column. */
  readonly gutter?: number
  readonly testID?: string
}

const CHEVRON = 14

export function MediaRail({
  title,
  children,
  count,
  note,
  onSeeAll,
  gutter = SCREEN_GUTTER,
  testID,
}: MediaRailProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useMediaT()
  return (
    <View style={styles.rail} testID={testID}>
      <View style={[styles.head, { paddingHorizontal: gutter }]}>
        <Text
          style={[styles.title, { color: colors.foreground }]}
          accessibilityRole="header"
          numberOfLines={1}
        >
          {title}
        </Text>
        {count !== undefined ? (
          <Text style={[styles.count, { color: colors.foregroundMuted }]}>{count}</Text>
        ) : null}
        <View style={styles.spring} />
        {onSeeAll !== undefined ? (
          <Pressable
            style={styles.all}
            accessibilityRole="button"
            accessibilityLabel={t('media.home.seeAllOf', { title })}
            hitSlop={SPACING.lg}
            onPress={onSeeAll}
          >
            <Text style={[styles.allText, { color: colors.primary }]}>
              {t('media.home.seeAll')}
            </Text>
            <Icon name="chevron-right" size={CHEVRON} color={colors.primary} />
          </Pressable>
        ) : null}
      </View>
      {note === undefined ? null : (
        <Text style={[styles.note, { paddingHorizontal: gutter, color: colors.foregroundMuted }]}>
          {note}
        </Text>
      )}
      {/* scroll-inset-ok: a horizontal strip, not a screen scroller */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.row, { paddingHorizontal: gutter }]}
      >
        {children}
      </ScrollView>
    </View>
  )
}

export interface MediaRailSkeletonProps {
  readonly tile: { readonly width: number; readonly height: number }
  /** The style of each line under a tile. */
  readonly lines: readonly TextStyle[]
  readonly testID?: string
}

const TITLE_WIDTH = 160
/** How much of its tile each line under it takes: a name, then a shorter word on it. */
const LINE_WIDTHS = ['80%', '55%'] as const

/** A shelf on its way: as high as the shelf, its tiles running out of the page like the real ones. */
export function MediaRailSkeleton({
  tile,
  lines,
  testID,
}: MediaRailSkeletonProps): React.JSX.Element {
  const { contentWidth } = useMediaFrame()
  return (
    <View style={styles.rail} testID={testID}>
      <View style={[styles.head, styles.gutter]}>
        <MediaSkeletonText style={styles.title} width={TITLE_WIDTH} />
      </View>
      <View style={[styles.row, styles.gutter, styles.shadows]}>
        {skeletonKeys(fillCount(contentWidth, tile.width + SPACING.lg)).map((key) => (
          <View key={key} style={[styles.shadow, { width: tile.width }]}>
            <MediaSkeleton style={tile} />
            {lines.map((line, index) => (
              <MediaSkeletonText key={index} style={line} width={LINE_WIDTHS[index] ?? '55%'} />
            ))}
          </View>
        ))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  rail: { gap: SPACING.lg },
  head: { flexDirection: 'row', alignItems: 'baseline', gap: SPACING.md },
  title: { flexShrink: 1, fontSize: 17, fontWeight: TYPOGRAPHY.weight.medium },
  count: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  // it belongs to the title: closer to it than the shelf is
  note: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 17, marginTop: -SPACING.md },
  spring: { flex: 1 },
  all: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  allText: { fontSize: 13, fontWeight: TYPOGRAPHY.weight.medium },
  row: { gap: SPACING.lg },
  gutter: { paddingHorizontal: SCREEN_GUTTER },
  shadows: { flexDirection: 'row', overflow: 'hidden' },
  shadow: { flexShrink: 0, gap: SPACING.md },
})
