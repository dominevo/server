/**
 * The name of a tile, in one line. A name of one word has nowhere to break: where it is a little wider
 * than its room it shrinks, not under 85 %, and only then is cut. Measured by layout, so it is the
 * same on the phone and in the browser.
 */
import { type ReactElement, useState } from 'react'
import {
  type LayoutChangeEvent,
  Text,
  type TextStyle,
  useWindowDimensions,
  View,
} from 'react-native'

const LEAST = 0.85
/** Widths come rounded to a point: a name scaled to exactly its room would still be cut. */
const SLACK = 2
/** Wider than any name: what is laid out in it takes its own width. */
const UNBOUNDED = 1000

export const isOneWord = (name: string): boolean => !/\s/.test(name.trim())

interface FitNameProps {
  readonly name: string
  readonly style: TextStyle & { readonly fontSize: number }
  readonly testID?: string | undefined
}

const widthOf = (event: LayoutChangeEvent): number => event.nativeEvent.layout.width

export function FitName({ name, style, testID }: FitNameProps): ReactElement {
  const { fontScale } = useWindowDimensions()
  const [room, setRoom] = useState<number | null>(null)
  const [measured, setMeasured] = useState<{ readonly of: string; readonly width: number } | null>(
    null,
  )
  const of = `${name} ${style.fontSize} ${fontScale}`
  const natural = measured?.of === of ? measured.width : null
  const scale =
    room === null || natural === null || natural <= room
      ? 1
      : Math.max(LEAST, (room - SLACK) / natural)
  return (
    <View testID="name-room" onLayout={(event) => setRoom(widthOf(event))}>
      {room === null || natural !== null ? null : (
        <View
          style={{
            position: 'absolute',
            width: UNBOUNDED,
            flexDirection: 'row',
            opacity: 0,
            pointerEvents: 'none',
          }}
        >
          <Text
            testID="name-measure"
            numberOfLines={1}
            onLayout={(event) => setMeasured({ of, width: widthOf(event) })}
            style={style}
          >
            {name}
          </Text>
        </View>
      )}
      <Text
        testID={testID ?? 'name-text'}
        numberOfLines={1}
        style={{ ...style, fontSize: style.fontSize * scale }}
      >
        {name}
      </Text>
    </View>
  )
}
