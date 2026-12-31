/**
 * "On 84 W": the state quietly, then the number. Drawn only where the two are measured to fit the
 * line, so that no number is ever cut; until then, and where they do not, what was drawn before.
 */
import { type ReactElement, type ReactNode, useState } from 'react'
import { Text, View } from 'react-native'
import { useTileLook } from './look'

export interface TileSideReading {
  /** Empty for a device that has no state of its own. */
  readonly state: string
  readonly value: string
}

/** One cell is too narrow for larger words than this; the label says them all. */
export const CELL_TEXT_SCALE = 1.3
/** Room enough to be measured in one line, whatever the cell. */
const MEASURE_WIDTH = 1000

interface ReadingLineProps {
  readonly reading: TileSideReading
  readonly quiet: string
  readonly ink: string
  /** Stands in where the two do not fit. */
  readonly children: ReactNode
}

export function ReadingLine({ reading, quiet, ink, children }: ReadingLineProps): ReactElement {
  const { typography } = useTileLook()
  const [room, setRoom] = useState(0)
  const [needed, setNeeded] = useState(0)
  const words = (
    <>
      {reading.state === '' ? null : `${reading.state} `}
      <Text style={{ color: ink, fontWeight: typography.weight.bold }}>{reading.value}</Text>
    </>
  )
  const style = { color: quiet, fontSize: typography.size.xs, textAlign: 'center' } as const
  const fits = needed > 0 && needed <= room
  return (
    <View testID="reading-line" onLayout={(event) => setRoom(event.nativeEvent.layout.width)}>
      {fits ? (
        <Text numberOfLines={1} maxFontSizeMultiplier={CELL_TEXT_SCALE} style={style}>
          {words}
        </Text>
      ) : (
        children
      )}
      <View
        style={{
          position: 'absolute',
          left: 0,
          width: MEASURE_WIDTH,
          flexDirection: 'row',
          opacity: 0,
          pointerEvents: 'none',
        }}
      >
        <Text
          testID="reading-measure"
          maxFontSizeMultiplier={CELL_TEXT_SCALE}
          style={style}
          onLayout={(event) => setNeeded(event.nativeEvent.layout.width)}
        >
          {words}
        </Text>
      </View>
    </View>
  )
}
