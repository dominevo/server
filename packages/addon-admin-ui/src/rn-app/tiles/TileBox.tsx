/** The rounded box of every tile, as tall as its size says, or as the cell it is in where that is higher. */
import { type ReactElement, type ReactNode, useContext } from 'react'
import { useWindowDimensions, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { CellRowsContext, tileHeight } from './grid'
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
  const rows = Math.max(size.h, useContext(CellRowsContext) ?? 0)
  return (
    <View
      testID={testID}
      style={{
        height: tileHeight({ w: size.w, h: rows }, fontScale),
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
