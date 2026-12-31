/** A number a finger moves: a tall bar for the brightness of a light, a wide one for the rest. */
import { useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { useKitValueDrag } from '../kit-parts'

const TALL = { width: 130, height: 300, borderRadius: 36 } as const
const WIDE = { height: 48, alignSelf: 'stretch', borderRadius: 16 } as const

export interface SheetLevelProps {
  readonly label: string
  readonly value: number | null
  readonly min: number
  readonly max: number
  readonly step: number
  readonly tall: boolean
  readonly disabled: boolean
  /** A command of this device is on its way: what was sent stays shown. */
  readonly waiting: boolean
  readonly words: (value: number | null) => string
  readonly onSet: (value: number) => void
  /** Without its line of words: the row it sits in names it. */
  readonly bare?: boolean
}

export function SheetLevel(props: SheetLevelProps): ReactElement {
  const { label, value, min, max, step, tall, disabled, waiting, words, onSet } = props
  const { colors, spacing, typography } = useKitTheme()
  const [sent, setSent] = useState<number | null>(null)
  // `sent` is in the list so that a command dropped without running is let go of too.
  useEffect(() => {
    if (!waiting) setSent(null)
  }, [waiting, value, sent])
  const held = sent ?? value
  const drag = useKitValueDrag({
    value: held,
    min,
    max,
    step,
    axis: tall ? 'y' : 'x',
    label,
    valueText: words(held),
    disabled,
    onCommit: (next) => {
      onSet(next)
      setSent(next)
    },
  })
  const part = `${(drag.fraction ?? 0) * 100}%` as const
  const shown = drag.dragging ? drag.shown : held
  const fill = {
    position: 'absolute',
    bottom: 0,
    left: 0,
    backgroundColor: colors.primaryFill,
  } as const
  const name = { color: colors.foreground, fontSize: typography.size.md }
  const strong = { ...name, fontWeight: typography.weight.bold }
  const bar = (
    <View
      {...drag.bind({
        ...(tall ? TALL : WIDE),
        overflow: 'hidden',
        backgroundColor: colors.surfaceHover,
      })}
      testID="sheet-level"
    >
      <View style={[fill, tall ? { right: 0, height: part } : { top: 0, width: part }]} />
    </View>
  )
  // The tall one is the sheet's own subject: its number is big and needs no name.
  if (tall) {
    return (
      <View style={{ alignItems: 'center', alignSelf: 'stretch', gap: spacing.md }}>
        {bar}
        <Text style={{ ...strong, fontSize: typography.size.xl }}>{words(shown)}</Text>
      </View>
    )
  }
  if (props.bare === true) return bar
  return (
    <View style={{ alignSelf: 'stretch', gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}>
        <Text style={[name, { flexShrink: 1 }]}>{label}</Text>
        <Text style={strong}>{words(shown)}</Text>
      </View>
      {bar}
    </View>
  )
}
