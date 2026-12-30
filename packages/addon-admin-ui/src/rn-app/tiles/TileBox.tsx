/** The rounded box of every tile, as tall as its size says. */
import type { ReactElement, ReactNode } from 'react'
import { useWindowDimensions, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { tileHeight } from './grid'
import { useTileLook, type WarnLook } from './look'

interface TileBoxProps {
  readonly size: GridSize
  /** A colour over the whole tile: something that asks to be seen. */
  readonly wash?: Pick<WarnLook, 'fill' | 'strength'>
  readonly testID?: string
  readonly children: ReactNode
}

export function TileBox({ size, wash, testID, children }: TileBoxProps): ReactElement {
  const { tileColor, tileRadius } = useTileLook()
  const { fontScale } = useWindowDimensions()
  return (
    <View
      testID={testID}
      style={{
        height: tileHeight(size, fontScale),
        borderRadius: tileRadius,
        backgroundColor: tileColor,
        overflow: 'hidden',
      }}
    >
      {wash === undefined ? null : (
        <View
          testID="tile-wash"
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: wash.fill,
            opacity: wash.strength,
          }}
        />
      )}
      {children}
    </View>
  )
}
