/**
 * MediaLetterRail — the letters a list sorted by title holds, down the right edge of a phone: a
 * tap starts the list at that letter, and a finger sliding over them shows each one large until it
 * leaves or rests. Only letters that have titles are drawn, with `#` first for the titles before the
 * alphabet and `…` last for those after it.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { useBottomInset } from '../media-bottom-inset.js'
import type { MediaBrowseLetter } from '../media-browse.js'
import { letterJumpLabel } from '../media-browse-labels.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { LETTER_MAX_HEIGHT, LETTER_MIN_HEIGHT, useLetterDrag } from '../use-letter-drag.js'
import { useMediaT } from '../use-media-t.js'

/** The width the rail takes from the list beside it. */
export const LETTER_RAIL_WIDTH = 24
const LETTER_HIT_SLOP = 6
const LARGE_BOX = 96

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
  const { rail, handlers, held, measure, press } = useLetterDrag(letters, onPick)
  const lit = held?.cursor ?? active
  const large =
    held === null ? null : (
      <View style={styles.over} pointerEvents="none">
        <View
          style={[styles.large, { backgroundColor: colors.surface, borderColor: colors.border }]}
          testID="media-letter-large"
          pointerEvents="none"
        >
          <Text style={[styles.largeText, { color: colors.foreground }]}>{held.letter}</Text>
        </View>
      </View>
    )
  const letterRail = (
    <View
      ref={rail}
      style={[styles.rail, { bottom }]}
      testID="media-letter-rail"
      accessibilityLabel={t('media.browse.letters')}
      onLayout={measure}
      {...handlers}
    >
      {letters.map((entry) => {
        const on = entry.cursor === lit
        return (
          <Pressable
            key={entry.letter}
            accessibilityRole="button"
            accessibilityLabel={letterJumpLabel(t, entry.letter)}
            accessibilityState={{ selected: on }}
            testID={`media-letter-${entry.letter}`}
            hitSlop={LETTER_HIT_SLOP}
            style={[
              styles.letter,
              held?.cursor === entry.cursor && { backgroundColor: colors.surface },
            ]}
            onPress={() => press(entry)}
          >
            <Text style={[styles.text, { color: on ? colors.primary : colors.foregroundMuted }]}>
              {entry.letter}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
  return (
    <>
      {large}
      {letterRail}
    </>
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
    maxHeight: LETTER_MAX_HEIGHT,
    borderRadius: RADIUS.pill,
    width: LETTER_RAIL_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.bold },
  // Centred on the page the rail stands on.
  over: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  large: {
    width: LARGE_BOX,
    height: LARGE_BOX,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  largeText: { fontSize: TYPOGRAPHY.size.xxxl * 2, fontWeight: TYPOGRAPHY.weight.bold },
})
