/**
 * The previews of the Add sheet, laid out as a section of the page lays its tiles: in the columns of
 * the page, wrapping, on the ground of the page so that a tile reads as a tile. The sheet is narrower
 * than the page by its own edges, so the whole is made smaller by that much and nothing is cut.
 */
import { useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, type ReactNode, useState } from 'react'
import { View } from 'react-native'
import { GRID_GAP } from '../../tiles/grid'
import type { ArrangedPage } from '../tile-sheets'

interface FittedTilesProps {
  readonly page: ArrangedPage
  readonly children: ReactNode
}

/** What the tiles are drawn at in a room `width` wide: 1 is the page's own size, never more. */
export const fittedScale = (width: number | null, pageWidth: number): number =>
  width === null || width <= 0 || pageWidth <= 0 ? 1 : Math.min(1, width / pageWidth)

export function FittedTiles({ page, children }: FittedTilesProps): ReactElement {
  const { colors, spacing, radius } = useKitTheme()
  const pageWidth = page.columns * page.steps.step - GRID_GAP
  const [width, setWidth] = useState<number | null>(null)
  const [height, setHeight] = useState<number | null>(null)
  const scale = fittedScale(width, pageWidth)
  return (
    <View
      style={{
        padding: spacing.md,
        borderRadius: radius.tile ?? radius.xl,
        backgroundColor: colors.background,
      }}
    >
      <View
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={{ height: height === null ? undefined : height * scale, overflow: 'hidden' }}
      >
        <View
          testID="add-tiles"
          onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
          style={{
            width: pageWidth,
            flexDirection: 'row',
            flexWrap: 'wrap',
            // A short tile beside a tall one keeps its own height.
            alignItems: 'flex-start',
            gap: GRID_GAP,
            // Made smaller from its top left corner: a scale alone shrinks towards the middle.
            transform: [
              { translateX: (-pageWidth * (1 - scale)) / 2 },
              { translateY: (-(height ?? 0) * (1 - scale)) / 2 },
              { scale },
            ],
          }}
        >
          {children}
        </View>
      </View>
    </View>
  )
}
