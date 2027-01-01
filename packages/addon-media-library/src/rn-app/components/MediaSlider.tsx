/**
 * MediaSlider — a named value on a track, dragged with the kit's gesture so a page still scrolls
 * under it. `onPreview` says where the finger is; the value is sent once, when it is let go. A viewer
 * without the gesture steps the value with two buttons.
 */
import React, { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import * as ViewerKit from '@dominevo/viewer-kit'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY } from '../media-tokens.js'

const TRACK = 4
const THUMB = 20
const HIT = 44

export interface MediaSliderProps {
  readonly label: string
  readonly value: number
  readonly min: number
  readonly max: number
  readonly step: number
  /** The value in words. */
  readonly format: (value: number) => string
  /** The value under the finger; `null` when the drag is over. */
  readonly onPreview: (value: number | null) => void
  readonly onCommit: (value: number) => void
  /** Hide the bottom hairline (the last row in a card). */
  readonly last?: boolean
  readonly testID: string
}

type Drag = NonNullable<typeof ViewerKit.useKitValueDrag>

/** Read once: a viewer has the gesture or it does not. */
const useDrag: Drag | undefined =
  typeof ViewerKit.useKitValueDrag === 'function' ? ViewerKit.useKitValueDrag : undefined

function Frame({
  label,
  text,
  last,
  testID,
  children,
}: {
  readonly label: string
  readonly text: string
  readonly last: boolean
  readonly testID: string
  readonly children: React.ReactNode
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View
      testID={testID}
      style={[
        styles.row,
        { borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.borderSubtle },
      ]}
    >
      <View style={styles.head}>
        <Text style={[styles.label, { color: colors.foreground }]}>{label}</Text>
        <Text style={[styles.value, TABULAR, { color: colors.foregroundMuted }]}>{text}</Text>
      </View>
      {children}
    </View>
  )
}

function DraggedSlider({
  drag: useTheDrag,
  ...props
}: MediaSliderProps & { readonly drag: Drag }): React.JSX.Element {
  const { label, value, min, max, step, format, onPreview, onCommit, last = false, testID } = props
  const { colors } = useKitTheme()
  // The value let go stays where it was put until the one given says the same.
  const [sent, setSent] = useState<number | null>(null)
  useEffect(() => setSent(null), [value])
  const shown = sent ?? value
  const drag = useTheDrag({
    label,
    valueText: format(shown),
    value: shown,
    min,
    max,
    step,
    start: 'finger',
    inset: THUMB / 2,
    onPreview,
    onCommit: (next) => {
      setSent(next)
      onCommit(next)
    },
  })
  const fraction = drag.fraction ?? 0
  return (
    <Frame label={label} text={format(drag.shown ?? shown)} last={last} testID={testID}>
      <View {...drag.bind(styles.touch)}>
        <View pointerEvents="none" style={[styles.track, { backgroundColor: colors.border }]}>
          <View
            style={[styles.fill, { width: `${fraction * 100}%`, backgroundColor: colors.primary }]}
          />
        </View>
        {drag.length === 0 ? null : (
          <View
            pointerEvents="none"
            style={[
              styles.thumb,
              {
                left: fraction * (drag.length - THUMB),
                backgroundColor: colors.onPicture,
                borderColor: colors.border,
              },
            ]}
          />
        )}
      </View>
    </Frame>
  )
}

function SteppedSlider(props: MediaSliderProps): React.JSX.Element {
  const { label, value, min, max, step, format, onCommit, last = false, testID } = props
  const { colors } = useKitTheme()
  const button = (direction: -1 | 1): React.JSX.Element => {
    const next = Math.min(max, Math.max(min, value + direction * step))
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} ${format(next)}`}
        testID={`${testID}-${direction > 0 ? 'more' : 'less'}`}
        disabled={next === value}
        onPress={() => onCommit(next)}
        style={styles.step}
      >
        <Icon name={direction > 0 ? 'plus' : 'minus'} size={22} color={colors.foreground} />
      </Pressable>
    )
  }
  return (
    <Frame label={label} text={format(value)} last={last} testID={testID}>
      <View style={styles.steps}>
        {button(-1)}
        {button(1)}
      </View>
    </Frame>
  )
}

export function MediaSlider(props: MediaSliderProps): React.JSX.Element {
  return useDrag === undefined ? (
    <SteppedSlider {...props} />
  ) : (
    <DraggedSlider {...props} drag={useDrag} />
  )
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.lg, paddingBottom: SPACING.xs },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontSize: TYPOGRAPHY.size.md },
  value: { fontSize: TYPOGRAPHY.size.md },
  touch: { height: HIT, justifyContent: 'center' },
  track: {
    height: TRACK,
    borderRadius: RADIUS.pill,
    marginHorizontal: THUMB / 2,
    overflow: 'hidden',
  },
  fill: { height: TRACK },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  steps: { flexDirection: 'row', justifyContent: 'flex-end', gap: SPACING.md },
  step: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
})
