/**
 * MediaCatalogueFrame — where the lists of the Catalogue stand on a computer: a card each, the titles
 * on the left, the calendar beside them. The page and its placeholders are laid out by the same pieces.
 */

import { useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'

export interface CatalogueCardProps {
  /** Absent for a card that begins with what it holds. */
  readonly title?: string
  readonly count?: string | null
  /** The card is a column of its own, beside the others. */
  readonly column?: boolean
  /** What stands at the end of the card's head. */
  readonly end?: React.ReactNode
  readonly children: React.ReactNode
}

export function CatalogueCard({
  title,
  count = null,
  column = false,
  end,
  children,
}: CatalogueCardProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const heading =
    title === undefined ? null : (
      <View style={styles.cardTitle}>
        <Text style={[styles.title, { color: colors.foreground }]} accessibilityRole="header">
          {title}
        </Text>
        {count === null ? null : (
          <Text style={[styles.count, { color: colors.foregroundMuted }]}>{count}</Text>
        )}
      </View>
    )
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.border },
        column ? styles.column : null,
      ]}
    >
      {end === undefined ? (
        heading
      ) : (
        <View style={styles.cardHead}>
          {heading}
          <View style={styles.end}>{end}</View>
        </View>
      )}
      {children}
    </View>
  )
}

/** The wider column on the left, for the cards that stand one under the other. */
export function CatalogueStack({
  children,
}: {
  readonly children: React.ReactNode
}): React.JSX.Element {
  return <View style={styles.stack}>{children}</View>
}

const styles = StyleSheet.create({
  stack: { flex: 1.3, gap: SPACING['2xl'] },
  column: { flex: 1 },
  card: { borderWidth: 1, borderRadius: RADIUS.xl, padding: SPACING.xl, gap: SPACING.sm },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xl },
  // the heading keeps its words on one line: what stands at the end is what gives way
  cardTitle: {
    flexGrow: 1,
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: SPACING.md,
  },
  end: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: SPACING.xl },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  count: { fontSize: TYPOGRAPHY.size.sm },
})
