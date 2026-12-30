/** The rounded box of every tile, as tall as its size says. */
import type { ReactElement, ReactNode } from 'react'
import { useWindowDimensions, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { tileHeight } from './grid'
import { useTileLook } from './look'

interface TileBoxProps {
  readonly size: GridSize
  /** A colour that fills the whole tile: something that asks to be seen. */
  readonly color?: string
  readonly testID?: string
  readonly children: ReactNode
}

export function TileBox({ size, color, testID, children }: TileBoxProps): ReactElement {
  const { tileColor, tileRadius } = useTileLook()
  const { fontScale } = useWindowDimensions()
  return (
    <View
      testID={testID}
      style={{
        height: tileHeight(size, fontScale),
        borderRadius: tileRadius,
        backgroundColor: color ?? tileColor,
        overflow: 'hidden',
      }}
    >
      {children}
    </View>
  )
}
