import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { View } from 'react-native'
import { toneLook, useTileLook } from './look'
import type { TileTone } from './types'

/** The glyph is this much of its circle. */
const GLYPH = 0.52

interface IconCircleProps {
  readonly icon: string
  readonly tone: TileTone
  readonly side: number
  /** On a tile filled with a colour: the circle takes the ink and the glyph the colour. */
  readonly inverted?: boolean
}

export function IconCircle({ icon, tone, side, inverted }: IconCircleProps): ReactElement {
  const { colors, radius } = useTileLook()
  const look = toneLook(colors, tone)
  return (
    <View style={{ width: side, height: side, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          position: 'absolute',
          width: side,
          height: side,
          borderRadius: radius.pill,
          backgroundColor: inverted === true ? look.ink : look.fill,
          opacity: inverted === true ? 1 : look.strength,
        }}
      />
      {/* In its own view: on the web a bare drawing is painted under the fill beside it. */}
      <View>
        <Icon name={icon} size={side * GLYPH} color={inverted === true ? look.fill : look.ink} />
      </View>
    </View>
  )
}
