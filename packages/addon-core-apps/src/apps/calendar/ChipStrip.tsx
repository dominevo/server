/**
 * ChipStrip — a row of numbers to pick one from (hours, minutes), scrolled so the chosen one is in view when the sheet
 * opens. Later picks do not move the row: the person is already looking at what they tapped.
 */
import React, { useRef } from 'react'
import {
  ScrollView,
  StyleSheet,
  View,
  type LayoutRectangle,
  type ScrollViewHandle,
} from 'react-native'
import { FilterChip } from './kit-parts.js'
import { SPACING } from './tokens.js'

export interface ChipStripProps {
  readonly choices: readonly number[]
  readonly chosen: number
  readonly onPick: (choice: number) => void
}

export function ChipStrip({ choices, chosen, onPick }: ChipStripProps): React.JSX.Element {
  const strip = useRef<ScrollViewHandle>(null)
  const stripWidth = useRef<number | null>(null)
  const chosenAt = useRef<LayoutRectangle | null>(null)
  const placed = useRef(false)
  // The strip and the chip are measured in either order: the last of the two places the row, once.
  const place = (): void => {
    if (placed.current || stripWidth.current === null || chosenAt.current === null) return
    placed.current = true
    const { x, width } = chosenAt.current
    strip.current?.scrollTo({
      x: Math.max(0, x + width / 2 - stripWidth.current / 2),
      animated: false,
    })
  }
  return (
    <ScrollView
      ref={strip}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chips}
      onLayout={(event) => {
        stripWidth.current = event.nativeEvent.layout.width
        place()
      }}
    >
      {choices.map((choice) => (
        <View
          key={choice}
          onLayout={(event) => {
            if (choice !== chosen) return
            chosenAt.current = event.nativeEvent.layout
            place()
          }}
        >
          <FilterChip
            label={String(choice).padStart(2, '0')}
            active={choice === chosen}
            onPress={() => onPick(choice)}
            raised
          />
        </View>
      ))}
    </ScrollView>
  )
}

const styles = StyleSheet.create({ chips: { gap: SPACING.md } })
