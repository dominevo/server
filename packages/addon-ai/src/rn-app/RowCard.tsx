/** RowCard — a card of rows, each an icon, a name and a line under it. Only read: no row does anything. */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SMALL_TEXT } from './markup/look.js'
import { ICON, RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'

export interface CardRow {
  readonly id: string
  readonly icon: string
  readonly title: string
  /** Empty: the name alone. */
  readonly detail: string
}

export interface RowCardProps {
  readonly rows: readonly CardRow[]
  readonly testID: string
}

export function RowCard({ rows, testID }: RowCardProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View
      testID={testID}
      style={[
        styles.card,
        { backgroundColor: colors.backgroundElevated, borderColor: colors.border },
      ]}
    >
      {rows.map(({ id, icon, title, detail }) => (
        <View
          key={id}
          testID={`${testID}-row`}
          accessible
          accessibilityLabel={detail === '' ? title : `${title}, ${detail}`}
          style={styles.row}
        >
          <Icon name={icon} size={ICON.lg} color={colors.foregroundMuted} />
          <View style={styles.words}>
            <Text style={[SMALL_TEXT, styles.title, { color: colors.foreground }]}>{title}</Text>
            {detail === '' ? null : (
              <Text style={[styles.detail, { color: colors.foregroundMuted }]}>{detail}</Text>
            )}
          </View>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: RADIUS.lg, paddingVertical: SPACING.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md,
  },
  words: { flex: 1 },
  title: { fontWeight: TYPOGRAPHY.weight.medium },
  detail: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl },
})
