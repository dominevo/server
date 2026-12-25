/**
 * MediaRail — a titled horizontal shelf. The shelf scrolls sideways inside the page gutter; its
 * title is a header for assistive tech, with how many titles the whole list holds when the hub
 * said it and the way to that list.
 */
import React from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'

export interface MediaRailProps {
  readonly title: string
  readonly children: React.ReactNode
  /** How many titles the whole list holds. */
  readonly count?: number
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

const styles = StyleSheet.create({
  rail: { gap: SPACING.lg },
  head: { flexDirection: 'row', alignItems: 'baseline', gap: SPACING.md },
  title: { flexShrink: 1, fontSize: 17, fontWeight: TYPOGRAPHY.weight.medium },
  count: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  spring: { flex: 1 },
  all: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  allText: { fontSize: 13, fontWeight: TYPOGRAPHY.weight.medium },
  row: { gap: SPACING.lg },
})
