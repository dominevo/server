/**
 * MediaLetterRail — the letters a list sorted by title holds, down the right edge of a phone: a
 * tap starts the list at that letter. Only letters that have titles are drawn, with `#` first for
 * the titles before the alphabet and `…` last for those after it.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { haptics, useKitTheme } from '@dominevo/viewer-kit'
import { useBottomInset } from '../media-bottom-inset.js'
import type { MediaBrowseLetter } from '../media-browse.js'
import { letterJumpLabel } from '../media-browse-labels.js'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'

/** The width the rail takes from the list beside it. */
export const LETTER_RAIL_WIDTH = 24
const LETTER_MIN_HEIGHT = 14
const LETTER_HIT_SLOP = 6

export interface MediaLetterRailProps {
  readonly letters: readonly MediaBrowseLetter[]
  /** The cursor the list currently starts at; `null` is the top. */
  readonly active: string | null
  readonly onPick: (letter: MediaBrowseLetter) => void
}

export function MediaLetterRail({
  letters,
  active,
  onPick,
}: MediaLetterRailProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  // The section bar floats over the page: the last letter ends above it, as the list does.
  const bottom = useBottomInset(SPACING.sm)
  return (
    <View
      style={[styles.rail, { bottom }]}
      testID="media-letter-rail"
      accessibilityLabel={t('media.browse.letters')}
    >
      {letters.map((entry) => {
        const on = entry.cursor === active
        return (
          <Pressable
            key={entry.letter}
            accessibilityRole="button"
            accessibilityLabel={letterJumpLabel(t, entry.letter)}
            accessibilityState={{ selected: on }}
            testID={`media-letter-${entry.letter}`}
            hitSlop={LETTER_HIT_SLOP}
            style={styles.letter}
            onPress={() => {
              haptics.tap()
              onPick(entry)
            }}
          >
            <Text style={[styles.text, { color: on ? colors.primary : colors.foregroundMuted }]}>
              {entry.letter}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  rail: {
    position: 'absolute',
    top: SPACING.lg,
    right: 0,
    width: LETTER_RAIL_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  letter: {
    flexGrow: 1,
    flexShrink: 1,
    minHeight: LETTER_MIN_HEIGHT,
    maxHeight: 28,
    width: LETTER_RAIL_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.bold },
})
