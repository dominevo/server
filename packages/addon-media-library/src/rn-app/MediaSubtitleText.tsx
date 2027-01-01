/**
 * MediaSubtitleText — the lines of one cue in a look: its colour and weight, an outline or a soft
 * shadow, and a box behind the text. The outline is the same line drawn around itself, since a
 * phone's text takes one shadow only.
 */
import React from 'react'
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native'
import {
  SUBTITLE_COLOURS,
  SUBTITLE_INK,
  SUBTITLE_WEIGHT,
  type SubtitleLook,
} from './media-subtitle-look.js'
import type { CueRun } from './media-vtt.js'
import { withAlpha } from './media-tokens.js'

/** The outline's width at this size of text, per the drawing's 1 point at 19. */
const OUTLINE_OF_FONT = 1 / 19
const AROUND = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
] as const

const HIDDEN = {
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const

function runStyle({ italic, bold, underline }: CueRun): TextStyle {
  return {
    ...(italic === true ? { fontStyle: 'italic' as const } : {}),
    ...(bold === true ? { fontWeight: '800' as const } : {}),
    ...(underline === true ? { textDecorationLine: 'underline' as const } : {}),
  }
}

interface LineProps {
  readonly runs: readonly CueRun[]
  readonly style: StyleProp<TextStyle>
  readonly box: string | null
}

function Line({ runs, style, box }: LineProps): React.JSX.Element {
  const pieces = runs.map((run, index) => (
    <Text key={index} style={runStyle(run)}>
      {run.text}
    </Text>
  ))
  return (
    <Text style={style}>
      {box === null ? (
        pieces
      ) : (
        <Text style={{ backgroundColor: box }}>
          {'\u00a0'}
          {pieces}
          {'\u00a0'}
        </Text>
      )}
    </Text>
  )
}

export interface MediaSubtitleTextProps {
  readonly lines: readonly (readonly CueRun[])[]
  readonly look: SubtitleLook
  readonly fontSize: number
}

export function MediaSubtitleText({
  lines,
  look,
  fontSize,
}: MediaSubtitleTextProps): React.JSX.Element {
  const base: TextStyle = {
    fontSize,
    lineHeight: Math.round(fontSize * 1.35),
    fontWeight: SUBTITLE_WEIGHT[look.preset],
    textAlign: 'center',
  }
  const box = look.background > 0 ? withAlpha(SUBTITLE_INK, look.background / 100) : null
  const width =
    look.outline === 'normal' || look.outline === 'strong'
      ? Math.max(1, fontSize * OUTLINE_OF_FONT) * (look.outline === 'strong' ? 2 : 1)
      : 0
  const shadow: TextStyle =
    look.outline === 'soft'
      ? {
          textShadowColor: SUBTITLE_INK,
          textShadowOffset: { width: 0, height: 1 },
          textShadowRadius: fontSize / 3,
        }
      : {}
  const drop: TextStyle = {
    textShadowColor: SUBTITLE_INK,
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 4,
  }
  const colour = SUBTITLE_COLOURS[look.colour]
  return (
    <View style={styles.cue}>
      {lines.map((runs, index) => (
        <View key={index}>
          {width > 0
            ? AROUND.map(([x, y]) => (
                <View
                  key={`${x},${y}`}
                  {...HIDDEN}
                  aria-hidden
                  style={[
                    styles.copy,
                    { transform: [{ translateX: x * width }, { translateY: y * width }] },
                  ]}
                >
                  <Line
                    runs={runs}
                    box={null}
                    style={[base, { color: SUBTITLE_INK }, y === 1 && x === 0 ? drop : null]}
                  />
                </View>
              ))
            : null}
          <Line runs={runs} box={box} style={[base, shadow, { color: colour }]} />
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  cue: { alignItems: 'center' },
  copy: { position: 'absolute', top: 0, left: 0, right: 0 },
})
