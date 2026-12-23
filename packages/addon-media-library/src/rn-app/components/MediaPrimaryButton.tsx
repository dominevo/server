/**
 * MediaPrimaryButton — the one filled button of a sheet or a page ("Play on <TV>", "Continue
 * here"): the accent fill, a glyph and a word. The kit's own button arrives with a later host API
 * than this app declares, so the same shape is drawn here from the theme tokens.
 */
import React from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { haptics, Icon, useKitTheme } from '@dominevo/viewer-kit'

const DISABLED_OPACITY = 0.45

export interface MediaPrimaryButtonProps {
  readonly icon: string
  readonly label: string
  readonly onPress: () => void
  readonly disabled?: boolean
  /** Take the row's free width. */
  readonly grow?: boolean
  readonly testID?: string
}

export function MediaPrimaryButton({
  icon,
  label,
  onPress,
  disabled = false,
  grow = false,
  testID,
}: MediaPrimaryButtonProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      accessibilityLabel={label}
      disabled={disabled}
      testID={testID}
      style={[
        styles.button,
        grow ? styles.grow : null,
        disabled ? styles.disabled : null,
        { backgroundColor: colors.primary },
      ]}
      onPress={() => {
        haptics.tap()
        onPress()
      }}
    >
      <Icon name={icon} size={18} color={colors.primaryForeground} />
      <Text style={[styles.text, { color: colors.primaryForeground }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: {
    height: 48,
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.md,
  },
  grow: { flex: 1 },
  disabled: { opacity: DISABLED_OPACITY },
  text: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.bold, flexShrink: 1 },
})
