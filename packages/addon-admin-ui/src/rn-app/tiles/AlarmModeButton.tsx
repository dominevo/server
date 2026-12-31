/** One mode of an alarm, on its tile and in its sheet: the one it is in wears the wash of a success. */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useTileLook } from './look'
import { openerActions } from './parts'

const MODE_HEIGHT = 44
const LEAST = 40
const GLYPH = 18

interface AlarmModeButtonProps {
  readonly label: string
  /** What a screen reader says, where it is more than the label. */
  readonly spoken: string
  readonly current: boolean
  /** Absent: it cannot be chosen. */
  readonly onPress: (() => void) | undefined
  readonly onLongPress?: () => void
  readonly openLabel?: string
  /** In the control style: its picture over its word, as tall as its row, the current one whole. */
  readonly icon?: string
}

export function AlarmModeButton(props: AlarmModeButtonProps): ReactElement {
  const { label, spoken, current, onPress, onLongPress, openLabel, icon } = props
  const { colors, radius, spacing, typography } = useTileLook()
  const whole = icon !== undefined
  const ink = current ? (whole ? colors.backgroundElevated : colors.success) : colors.foreground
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
        ...(whole ? { minHeight: LEAST } : { height: MODE_HEIGHT }),
        gap: spacing.xs,
        borderRadius: radius.xl,
        overflow: 'hidden',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: whole ? spacing.xs : spacing.sm,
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
          opacity: current && !whole ? 0.24 : 1,
        }}
      />
      {whole ? (
        <View>
          <Icon name={icon} size={GLYPH} color={ink} />
        </View>
      ) : null}
      <Text
        numberOfLines={1}
        style={{
          color: ink,
          // Two beside each other leave a long word little room.
          fontSize: whole ? typography.size.xs : typography.size.sm,
          fontWeight: typography.weight.bold,
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}
