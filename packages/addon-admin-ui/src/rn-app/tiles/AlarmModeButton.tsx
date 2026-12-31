/** One mode of an alarm, on its tile and in its sheet: the one it is in wears the wash of a success. */
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useTileLook } from './look'
import { openerActions } from './parts'

const MODE_HEIGHT = 44

interface AlarmModeButtonProps {
  readonly label: string
  /** What a screen reader says, where it is more than the label. */
  readonly spoken: string
  readonly current: boolean
  /** Absent: it cannot be chosen. */
  readonly onPress: (() => void) | undefined
  readonly onLongPress?: () => void
  readonly openLabel?: string
}

export function AlarmModeButton(props: AlarmModeButtonProps): ReactElement {
  const { label, spoken, current, onPress, onLongPress, openLabel } = props
  const { colors, radius, spacing, typography } = useTileLook()
  // A mode that cannot be chosen is still held to open the sheet: a disabled box takes no hold.
  const dead = !onPress && !onLongPress
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityState={{ selected: current, disabled: dead }}
      disabled={dead}
      onPress={onPress}
      onLongPress={onLongPress}
      {...openerActions(onLongPress, openLabel)}
      style={{
        flex: 1,
        minWidth: 0,
        height: MODE_HEIGHT,
        borderRadius: radius.xl,
        overflow: 'hidden',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: spacing.sm,
        opacity: current || onPress ? 1 : 0.5,
      }}
    >
      <View
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          backgroundColor: current ? colors.success : colors.surfaceHover,
          opacity: current ? 0.24 : 1,
        }}
      />
      <Text
        numberOfLines={1}
        style={{
          color: current ? colors.success : colors.foreground,
          fontSize: typography.size.sm,
          fontWeight: typography.weight.bold,
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}
