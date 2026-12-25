/**
 * MediaTvRow — one TV in the "Play on" sheet: the glyph, the name and a line under it. A known TV is
 * chosen with a tap and shows its state beside the name; a found one has its button at the end.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, StatusPill, type StatusKind, useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS, SPACING, TYPOGRAPHY, withAlpha } from '../media-tokens.js'

const TILE = 44
const DIM_OPACITY = 0.55
const SELECTED_TINT = 0.12

export interface MediaTvChoice {
  readonly selected: boolean
  readonly disabled: boolean
  readonly accessibilityLabel: string
  readonly onPress: () => void
}

export interface MediaTvRowProps {
  readonly name: string
  readonly detail: string
  /** `danger` for a line that says what went wrong. */
  readonly detailTone?: 'neutral' | 'danger'
  /** The state in a word, beside the name. */
  readonly state?: { readonly status: StatusKind; readonly label: string }
  /** Absent = the row itself cannot be chosen. */
  readonly choice?: MediaTvChoice
  /** What stands at the end of the row. */
  readonly action?: React.ReactNode
  readonly testID?: string
}

export function MediaTvRow({
  name,
  detail,
  detailTone = 'neutral',
  state,
  choice,
  action,
  testID,
}: MediaTvRowProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const selected = choice?.selected === true
  const dim = choice?.disabled === true ? styles.dim : null
  const frame = [
    styles.row,
    {
      borderColor: selected ? colors.primary : colors.border,
      backgroundColor: selected ? withAlpha(colors.primary, SELECTED_TINT) : colors.surface,
    },
  ]
  const content = (
    <>
      <View style={[styles.tile, { backgroundColor: colors.background }, dim]}>
        <Icon name="tv" size={22} color={selected ? colors.primary : colors.foregroundMuted} />
      </View>
      <View style={styles.text}>
        {/* The state sits beside the name and drops under it when the row is narrow, so it never
            squeezes the sentence; it keeps its full colour on a TV that cannot be picked. */}
        <View style={styles.nameLine}>
          {/* a button at the end leaves half the width: the name may take a second line there */}
          <Text
            style={[styles.name, { color: colors.foreground }, dim]}
            numberOfLines={action === undefined ? 1 : 2}
          >
            {name}
          </Text>
          {state === undefined ? null : (
            <StatusPill status={state.status} label={state.label} size="sm" />
          )}
        </View>
        <Text
          accessibilityLiveRegion="polite"
          style={[
            styles.detail,
            { color: detailTone === 'danger' ? colors.danger : colors.foregroundMuted },
          ]}
        >
          {detail}
        </Text>
      </View>
      {action}
    </>
  )
  if (choice === undefined)
    return (
      <View style={frame} testID={testID}>
        {content}
      </View>
    )
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: choice.disabled }}
      accessibilityLabel={choice.accessibilityLabel}
      disabled={choice.disabled}
      testID={testID}
      onPress={choice.onPress}
      style={frame}
    >
      {content}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    padding: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  dim: { opacity: DIM_OPACITY },
  tile: {
    width: TILE,
    height: TILE,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, gap: SPACING.xs },
  nameLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: SPACING.md,
    rowGap: SPACING.xs,
  },
  name: { flexShrink: 1, fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  detail: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 18 },
})
