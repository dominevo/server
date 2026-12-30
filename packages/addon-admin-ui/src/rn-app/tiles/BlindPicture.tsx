/** A window with its blind as far down as it is: the sky behind, the slats over it. */
import { LinearGradient } from 'expo-linear-gradient'
import type { ReactElement } from 'react'
import { View } from 'react-native'
import { useTileLook } from './look'

const SLAT = 6
const SLAT_GAP = 2

interface BlindPictureProps {
  /** 0 closed to 1 open; `null` = unknown, and no blind is drawn at any height. */
  readonly open: number | null
  readonly height: number
}

export function BlindPicture({ open, height }: BlindPictureProps): ReactElement {
  const { colors, radius, sky } = useTileLook()
  const frame = { height, borderRadius: radius.xl, overflow: 'hidden' } as const
  if (open === null) return <View style={{ ...frame, backgroundColor: colors.surfaceHover }} />
  const down = Math.round(height * (1 - Math.min(1, Math.max(0, open))))
  const slats = Array.from({ length: Math.ceil(down / (SLAT + SLAT_GAP)) }, (_, at) => at)
  return (
    <View style={frame}>
      <LinearGradient
        colors={[sky?.clearTop ?? colors.info, sky?.clearBottom ?? colors.info]}
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      />
      <View
        testID="blind-slats"
        style={{ height: down, overflow: 'hidden', backgroundColor: colors.neutralFill }}
      >
        {slats.map((at) => (
          <View
            key={at}
            style={{
              height: SLAT,
              marginBottom: SLAT_GAP,
              backgroundColor: colors.foregroundSubtle,
            }}
          />
        ))}
      </View>
    </View>
  )
}
