/**
 * Every style a tile may have, side by side, each drawn as the tile the person would get: their own
 * device, the size that style brings, the proportions of the page. The chosen one is ringed, and a tap
 * on one chooses it. Nothing in them acts. They are all seen at once: the whole is made smaller until
 * it is no higher than `room`.
 */
import type { DashboardWidget } from '@dominevo/types/client'
import { useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, useState } from 'react'
import { Pressable, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import type { StyleChoice } from '../../dashboards/model/style-about'
import { GRID_GAP } from '../tiles/grid'
import { fitGallery } from './gallery-fit'
import { TilePreview } from './TilePreview'
import type { ArrangedPage } from './tile-sheets'

/** One style, as the tile it makes. */
export interface StyleLook {
  readonly choice: StyleChoice
  readonly label: string
  readonly widget: DashboardWidget
  readonly size: GridSize
}

interface StyleGalleryProps {
  readonly page: ArrangedPage
  readonly looks: readonly StyleLook[]
  readonly value: StyleChoice
  readonly onChoose: (choice: StyleChoice) => void
  /** The height the tiles may take. */
  readonly room: number
}

const RING = 2

export function StyleGallery(props: StyleGalleryProps): ReactElement {
  const { page, looks, value, onChoose, room } = props
  const { colors, spacing, radius } = useKitTheme()
  const [width, setWidth] = useState<number | null>(null)
  const fit = fitGallery(
    looks.map(({ size }) => size),
    page.steps,
    // Until it is measured: the width of the page, which it is never wider than.
    { width: width ?? page.columns * page.steps.step - GRID_GAP, height: room },
  )
  return (
    // The page's own ground: a tile is told from it as it is on the page.
    <View
      style={{
        padding: spacing.md,
        borderRadius: radius.tile ?? radius.xl,
        backgroundColor: colors.background,
      }}
    >
      <View
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={{ height: fit.innerHeight * fit.scale, overflow: 'hidden' }}
      >
        <View
          testID="style-gallery"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: fit.innerWidth,
            height: fit.innerHeight,
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: GRID_GAP,
            // Made smaller from its top left corner: a scale alone shrinks towards the middle.
            transform: [
              { translateX: (-fit.innerWidth * (1 - fit.scale)) / 2 },
              { translateY: (-fit.innerHeight * (1 - fit.scale)) / 2 },
              { scale: fit.scale },
            ],
          }}
        >
          {looks.map(({ choice, label, widget, size }) => (
            <View key={choice}>
              <TilePreview page={page} widget={widget} size={size} />
              {/* Over the tile, not around it: what the tile draws is never what is pressed. */}
              <Pressable
                testID={`style-look-${choice}`}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected: choice === value }}
                onPress={() => onChoose(choice)}
                style={{
                  position: 'absolute',
                  top: 0,
                  right: 0,
                  bottom: 0,
                  left: 0,
                  borderWidth: choice === value ? RING : 0,
                  borderColor: colors.primary,
                  borderRadius: radius.tile ?? radius.xl,
                }}
              />
            </View>
          ))}
        </View>
      </View>
    </View>
  )
}
