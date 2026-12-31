/** One colour a light can be sent to, as a round dot; the one it is in has a ring. */
import type { LightRgb } from '@dominevo/types'
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, View } from 'react-native'
import { TOUCH } from '../tiles/parts'

const RING = 2
const DOT = 32
const EDGE = 1

interface ColorDotProps {
  readonly rgb: LightRgb
  readonly label: string
  readonly selected: boolean
  readonly disabled: boolean
  readonly onPress: () => void
}

export function ColorDot({ rgb, label, selected, disabled, onPress }: ColorDotProps): ReactElement {
  const { colors, radius } = useKitTheme()
  // ui-check-ok: the colour sent to the lamp is data, not a theme colour
  const lamp = `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        width: TOUCH,
        height: TOUCH,
        borderRadius: radius.pill,
        borderWidth: RING,
        borderColor: selected ? colors.foreground : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <View
        style={{
          width: DOT,
          height: DOT,
          borderRadius: radius.pill,
          // A white dot on a light sheet needs an edge.
          borderWidth: EDGE,
          borderColor: colors.border,
          backgroundColor: lamp,
        }}
      />
    </Pressable>
  )
}
