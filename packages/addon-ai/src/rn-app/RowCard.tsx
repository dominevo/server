/** RowCard — a card of rows, each an icon, a name and a line under it. A row with a switch has it at its end. */
import { Icon, ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import React, { useCallback } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { SMALL_TEXT } from './markup/look.js'
import { ICON, RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'

export interface CardRow {
  readonly id: string
  readonly icon: string
  readonly title: string
  /** Empty: the name alone. */
  readonly detail: string
  readonly toggle?: RowToggle
}

export interface RowToggle {
  readonly on: boolean
  readonly busy: boolean
  readonly onChange: (on: boolean) => void
}

export interface RowCardProps {
  readonly rows: readonly CardRow[]
  readonly testID: string
}

function SwitchRow({
  row: { icon, title, detail },
  toggle: { on, busy, onChange },
  testID,
}: {
  readonly row: CardRow
  readonly toggle: RowToggle
  readonly testID: string
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const RowIcon = useCallback(
    () => <Icon name={icon} size={ICON.lg} color={colors.foregroundMuted} />,
    [icon, colors.foregroundMuted],
  )
  return (
    <ToggleRow
      last
      haptic="action"
      icon={RowIcon}
      label={title}
      {...(detail === '' ? {} : { description: detail })}
      descriptionTestID={`${testID}-detail`}
      switchTestID={`${testID}-switch`}
      switchAccessibilityLabel={title}
      value={on}
      disabled={busy}
      opacity={1}
      accessory={busy ? <ActivityIndicator size="small" color={colors.primary} /> : null}
      onValueChange={onChange}
    />
  )
}

export function RowCard({ rows, testID }: RowCardProps): React.JSX.Element {
  const { colors } = useKitTheme()
  // Beside a row with a switch, the line under a name has the grey the library gives it there.
  const detailColor = rows.some(({ toggle }) => toggle !== undefined)
    ? colors.foregroundSubtle
    : colors.foregroundMuted
  return (
    <View
      testID={testID}
      style={[
        styles.card,
        { backgroundColor: colors.backgroundElevated, borderColor: colors.border },
      ]}
    >
      {rows.map((row) => {
        const { id, icon, title, detail, toggle } = row
        return toggle !== undefined ? (
          <SwitchRow key={id} row={row} toggle={toggle} testID={testID} />
        ) : (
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
                <Text style={[styles.detail, { color: detailColor }]}>{detail}</Text>
              )}
            </View>
          </View>
        )
      })}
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
