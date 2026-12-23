/**
 * MediaOutlineButton — the secondary button beside a page's main one ("From the beginning",
 * "My list", "Continue here"): an outline, a glyph and a word. `active` draws it in the accent.
 */
import React from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { haptics, Icon, useKitTheme } from '@dominevo/viewer-kit'

export interface MediaOutlineButtonProps {
  readonly icon: string
  readonly label: string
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
  readonly testID?: string
}

export function MediaOutlineButton({
  icon,
  label,
  onPress,
  active = false,
  tone = 'neutral',
  grow = false,
  iconOnly = false,
  disabled = false,
  testID,
}: MediaOutlineButtonProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const ink = tone === 'danger' ? colors.danger : active ? colors.primary : colors.foreground
  const edge = tone === 'danger' ? colors.danger : active ? colors.primary : colors.border
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      accessibilityLabel={label}
      testID={testID}
      style={[
        styles.button,
        grow ? styles.grow : null,
        disabled ? styles.disabled : null,
        { borderColor: edge },
      ]}
      onPress={() => {
        haptics.tap()
        onPress()
      }}
    >
      <Icon name={icon} size={18} color={ink} />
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
  grow: { flex: 1 },
  disabled: { opacity: 0.45 },
  text: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
