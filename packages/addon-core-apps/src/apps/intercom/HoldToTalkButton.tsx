/**
 * HoldToTalkButton — the press-and-hold control of an Intercom row. It reports the finger going down and up; the host's
 * walkie decides what that means. Not pressable when the row is not talkable.
 */

import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { useIntercomText } from './use-intercom-text.js'

export interface HoldToTalkButtonProps {
  readonly name: string
  readonly active: boolean
  readonly disabled: boolean
  readonly onPressIn: () => void
  readonly onPressOut: () => void
  readonly testID?: string
}

export function HoldToTalkButton({
  name,
  active,
  disabled,
  onPressIn,
  onPressOut,
  testID,
}: HoldToTalkButtonProps): React.JSX.Element {
  const t = useIntercomText()
  const { colors } = useKitTheme()
  const label = t('v2.intercom.holdToTalk')
  const ink = active ? colors.primaryOn : colors.foreground
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${name}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      style={[
        styles.button,
        {
          backgroundColor: active ? colors.primaryFill : colors.surfaceHover,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      <Icon name="mic" size={18} color={ink} />
      <Text style={{ color: ink, fontSize: TYPOGRAPHY.size.sm }}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.pill,
    minHeight: 44,
  },
})
