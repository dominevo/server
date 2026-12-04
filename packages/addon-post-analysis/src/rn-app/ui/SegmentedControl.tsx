/**
 * SegmentedControl — equal-width segments, one chosen: the active segment is filled with the primary
 * colour on a track that reads as a control inside a card. Generic over the option value.
 *
 * Local on purpose: the host kit exports no segmented control (SelectRow is a sheet picker, not a row of segments).
 */
import React from 'react'
import { haptics, useKitTheme } from '@dominevo/viewer-kit'
import { Pressable, Text, View } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY } from '../nc-tokens.js'

export interface SegmentOption<T extends string> {
  readonly value: T
  readonly label: string
}

interface SegmentedControlProps<T extends string> {
  readonly options: readonly SegmentOption<T>[]
  readonly value: T
  readonly onChange: (value: T) => void
  /** `sm` uses the chips' type size, for a control inside a tight row. */
  readonly size?: 'md' | 'sm'
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
}: SegmentedControlProps<T>): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View
      style={{
        flexDirection: 'row',
        borderRadius: RADIUS.lg,
        padding: SPACING.xs,
        gap: SPACING.xs,
        backgroundColor: colors.background,
        borderColor: colors.border,
        borderWidth: 1,
      }}
    >
      {options.map((option) => {
        const active = option.value === value
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => {
              haptics.tap()
              onChange(option.value)
            }}
            style={{
              flex: 1,
              minWidth: 0,
              alignItems: 'center',
              paddingVertical: size === 'sm' ? SPACING.sm : SPACING.md,
              paddingHorizontal: SPACING.xs,
              borderRadius: RADIUS.md,
              backgroundColor: active ? colors.primary : 'transparent',
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                color: active ? colors.primaryForeground : colors.foregroundMuted,
                fontSize: size === 'sm' ? TYPOGRAPHY.size.sm : TYPOGRAPHY.size.md,
                fontWeight: active ? TYPOGRAPHY.weight.bold : TYPOGRAPHY.weight.regular,
              }}
            >
              {option.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}
