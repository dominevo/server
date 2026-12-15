/**
 * TabStrip — a row of tabs that scrolls sideways when it does not fit. One is active (underlined in the
 * primary colour); a tab can carry a danger dot, for "something to fix is on this tab".
 *
 * Local on purpose: the host kit exports no tab strip (`AppSections` is the app's section selector, not
 * a tab row inside a screen). Colours come from the kit's theme only.
 */
import React from 'react'
import { haptics, useKitTheme } from '@dominevo/viewer-kit'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { SPACING, TYPOGRAPHY } from '../nc-tokens.js'

export interface TabStripItem<T extends string> {
  readonly key: T
  readonly label: string
  /** A validation error lives on this tab. */
  readonly flagged?: boolean
  /** Spoken in place of the label when `flagged` (the dot alone is not read out). */
  readonly flaggedLabel?: string
}

interface TabStripProps<T extends string> {
  readonly tabs: readonly TabStripItem<T>[]
  readonly value: T
  readonly onChange: (key: T) => void
  readonly testID?: string
}

const DOT = 8

export function TabStrip<T extends string>({
  tabs,
  value,
  onChange,
  testID,
}: TabStripProps<T>): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    // scroll-inset-ok: a horizontal strip, not a screen scroller
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      {...(testID === undefined ? {} : { testID })}
      style={{ flexGrow: 0, borderBottomWidth: 1, borderBottomColor: colors.border }}
      contentContainerStyle={{ paddingHorizontal: SPACING.md }}
    >
      {tabs.map((tab) => {
        const active = tab.key === value
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={tab.flagged === true ? (tab.flaggedLabel ?? tab.label) : tab.label}
            onPress={() => {
              if (active) return
              haptics.tap()
              onChange(tab.key)
            }}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: SPACING.sm,
              paddingHorizontal: SPACING.lg,
              paddingVertical: SPACING.lg,
              borderBottomWidth: 2,
              borderBottomColor: active ? colors.primary : 'transparent',
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                color: active ? colors.foreground : colors.foregroundSubtle,
                fontSize: TYPOGRAPHY.size.md,
                fontWeight: active ? '700' : '600',
              }}
            >
              {tab.label}
            </Text>
            {tab.flagged === true ? (
              <View
                style={{
                  width: DOT,
                  height: DOT,
                  borderRadius: DOT / 2,
                  backgroundColor: colors.danger,
                }}
              />
            ) : null}
          </Pressable>
        )
      })}
    </ScrollView>
  )
}
