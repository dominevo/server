/** A round power button, filled where the device is lit. */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable } from 'react-native'
import { TOUCH } from '../tiles/parts'

const ICON = 20

interface PowerKeyProps {
  readonly label: string
  readonly lit: boolean
  readonly disabled: boolean
  readonly onPress: () => void
}

export function PowerKey({ label, lit, disabled, onPress }: PowerKeyProps): ReactElement {
  const { colors, radius } = useKitTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        width: TOUCH,
        height: TOUCH,
        borderRadius: radius.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: lit ? colors.primaryFill : colors.surfaceHover,
      }}
    >
      <Icon
        name="power"
        size={ICON}
        color={disabled ? colors.foregroundDisabled : lit ? colors.primaryOn : colors.foreground}
      />
    </Pressable>
  )
}
