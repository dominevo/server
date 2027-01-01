/**
 * MediaOutlineButton — the secondary button beside a page's main one ("From the beginning",
 * "My list", "Continue here"): an outline, a glyph and a word. `active` draws it in the accent,
 * `compact` is the small one at the end of a row, `busy` turns a wheel and refuses a second press.
 */
import React from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { haptics, Icon, useKitTheme } from '@dominevo/viewer-kit'

/** The small button is 36 points high: this makes its touch area 44. */
const COMPACT_HIT_SLOP = 4

export interface MediaOutlineButtonProps {
  /** Absent = the word alone. */
  readonly icon?: string
  readonly label: string
  /** What a screen reader says when the word alone does not name its object ("Add <TV>"). */
  readonly spokenLabel?: string
  readonly onPress: () => void
  readonly active?: boolean
  /** `danger` for an action that stops something. */
  readonly tone?: 'neutral' | 'danger'
  /** Take the row's free width. */
  readonly grow?: boolean
  /** Draw the glyph alone (a "more" menu); the label is still what a screen reader says. */
  readonly iconOnly?: boolean
  /** Not pressable yet (what it needs is still being read); drawn faded. */
  readonly disabled?: boolean
  /** What it asked for is on its way. */
  readonly busy?: boolean
  readonly compact?: boolean
  /** Narrow sides, for a phone's row of several buttons. */
  readonly tight?: boolean
  readonly testID?: string
}

export function MediaOutlineButton({
  icon,
  label,
  spokenLabel = label,
  onPress,
  active = false,
  tone = 'neutral',
  grow = false,
  iconOnly = false,
  disabled = false,
  busy = false,
  compact = false,
  tight = false,
  testID,
}: MediaOutlineButtonProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const inert = disabled || busy
  const ink = tone === 'danger' ? colors.danger : active ? colors.primary : colors.foreground
  const edge = tone === 'danger' ? colors.danger : active ? colors.primary : colors.border
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled: inert, busy }}
      disabled={inert}
      hitSlop={compact ? COMPACT_HIT_SLOP : 0}
      accessibilityLabel={spokenLabel}
      testID={testID}
      style={[
        styles.button,
        compact ? styles.compact : null,
        tight ? styles.tight : null,
        grow ? styles.grow : null,
        disabled ? styles.disabled : null,
        { borderColor: edge },
      ]}
      onPress={() => {
        haptics.tap()
        onPress()
      }}
    >
      {busy ? (
        <ActivityIndicator size="small" color={ink} />
      ) : icon === undefined ? null : (
        <Icon name={icon} size={18} color={ink} />
      )}
      {iconOnly ? null : (
        <Text style={[styles.text, { color: ink }]} numberOfLines={1}>
          {label}
        </Text>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: {
    height: 48,
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.md,
  },
  compact: { height: 36, paddingHorizontal: SPACING.lg, borderRadius: RADIUS.lg },
  tight: { paddingHorizontal: SPACING.md },
  grow: { flex: 1 },
  disabled: { opacity: 0.45 },
  text: { flexShrink: 1, fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
