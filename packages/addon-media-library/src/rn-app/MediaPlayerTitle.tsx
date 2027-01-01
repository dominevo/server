/**
 * MediaPlayerTitle — what the player says about the title: the series, the whole name (it wraps,
 * never cut) and the line of details. At the top beside Back on a wide window; under the picture,
 * with three lines of the description, in an upright one.
 */
import React, { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { SPACING, TYPOGRAPHY } from './media-tokens.js'
import { OVERVIEW_LINE_HEIGHT, overviewLines, type PlayerHeading } from './media-player-facts.js'

const FACT_GAP = '  •  '

export interface MediaPlayerTitleProps {
  readonly title: PlayerHeading
  readonly facts: readonly string[]
}

export function MediaPlayerTitle({ title, facts }: MediaPlayerTitleProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const ink = { color: colors.onPicture }
  return (
    <View style={styles.block}>
      {title.series === null ? null : (
        <Text style={[styles.series, ink]} testID="media-player-series">
          {title.series}
        </Text>
      )}
      <Text style={[styles.heading, ink]} testID="media-player-heading">
        {title.heading}
      </Text>
      {facts.length === 0 ? null : (
        <Text style={[styles.facts, ink]} testID="media-player-facts">
          {facts.join(FACT_GAP)}
        </Text>
      )}
    </View>
  )
}

export interface MediaPlayerInfoProps extends MediaPlayerTitleProps {
  /** Where it starts, and how much of the foot the bar and its buttons take. */
  readonly top: number
  readonly bottom: number
  readonly overview: string | null
  /** What a touch opens, said aloud. */
  readonly openLabel: string
  /**
   * Opens everything known about the title, for who does not touch the picture: a screen reader's
   * activation and a keyboard's Enter. A finger opens it through the picture's touch layer.
   */
  readonly onOpen: () => void
}

/**
 * Under the picture of an upright window, whether the controls show or not. It never reaches into
 * the foot: the description takes the lines that fit, and a touch opens it whole.
 */
export function MediaPlayerInfo({
  top,
  bottom,
  overview,
  openLabel,
  onOpen,
  title,
  facts,
}: MediaPlayerInfoProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const [room, setRoom] = useState(0)
  const [names, setNames] = useState(0)
  const lines =
    overview === null || overview === '' ? 0 : overviewLines(room - 2 * SPACING.lg, names)
  return (
    // The touch is the picture's to read (a tap here opens, a drag at the edge is still the volume).
    <View
      style={[styles.info, { top, bottom }]}
      pointerEvents="none"
      onLayout={(e) => setRoom(e.nativeEvent.layout.height)}
      testID="media-player-info"
    >
      {/* A button a screen reader and a keyboard can press: in a browser that is a press, on a
          phone the activate action. No finger reaches it, so nothing is opened twice. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={openLabel}
        accessibilityActions={ACTIVATE}
        onAccessibilityAction={onOpen}
        onPress={onOpen}
        style={styles.body}
      >
        <View onLayout={(e) => setNames(e.nativeEvent.layout.height)}>
          <MediaPlayerTitle title={title} facts={facts} />
        </View>
        {lines === 0 ? null : (
          <Text
            style={[styles.overview, { color: colors.onPicture }]}
            numberOfLines={lines}
            testID="media-player-overview"
          >
            {overview}
          </Text>
        )}
      </Pressable>
    </View>
  )
}

const ACTIVATE = [{ name: 'activate' }] as const

const styles = StyleSheet.create({
  block: { gap: SPACING.sm },
  series: { fontSize: TYPOGRAPHY.size.sm, opacity: 0.7 },
  heading: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  facts: { fontSize: TYPOGRAPHY.size.sm, opacity: 0.75 },
  info: { position: 'absolute', left: 0, right: 0, overflow: 'hidden' },
  body: { paddingHorizontal: SPACING.xl, paddingVertical: SPACING.lg, gap: SPACING.md },
  overview: { fontSize: TYPOGRAPHY.size.sm, lineHeight: OVERVIEW_LINE_HEIGHT, opacity: 0.75 },
})
