/**
 * A widget as the page would draw it, at a size in cells, with what its device says now. It is looked
 * at only: no touch reaches it. It has the size it has on the page; who wants it smaller scales it whole.
 */
import type { DashboardWidget } from '@dominevo/types/client'
import type { ReactElement } from 'react'
import { View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { CoveredContext } from '../tiles/covered'
import { GRID_GAP } from '../tiles/grid'
import type { ArrangedPage } from './tile-sheets'

interface TilePreviewProps {
  readonly page: ArrangedPage
  readonly widget: DashboardWidget
  readonly size: GridSize
  /** Drawn with other tiles than the page's own: a device that is not on it yet. */
  readonly draw?: ArrangedPage['draw']
}

export function TilePreview({ page, widget, size, draw }: TilePreviewProps): ReactElement {
  const { step, row } = page.steps
  return (
    <View
      testID="tile-preview"
      style={{
        width: size.w * step - GRID_GAP,
        height: size.h * row - GRID_GAP,
        pointerEvents: 'none',
      }}
    >
      <CoveredContext.Provider value={true}>
        {(draw ?? page.draw)(widget, size.w, size.h)}
      </CoveredContext.Provider>
    </View>
  )
}
