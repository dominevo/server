/** What every mapping of a widget is given. */
import type { DashboardWidget } from '@dominevo/types/client'
import type { KitCatalogText } from '@dominevo/viewer-kit'
import type { GridSize } from '../../dashboards/model/layout'

/** A day of a reading, as a sparkline draws it. */
export interface DayTrend {
  /** Equally spaced over the day; `null` where nobody measured. */
  readonly samples: readonly (number | null)[]
  readonly low: number
  readonly high: number
  readonly unit: string | null
  /** The name of the reading, where it is not the one the tile says. */
  readonly other: string | null
}

export interface MapContext {
  readonly widget: DashboardWidget
  /** The cells the widget takes. */
  readonly size: GridSize
  readonly text: KitCatalogText
  readonly language: string
  /** The values are from before: the hub is away or could not be asked. */
  readonly stale: boolean
  /** What became of the last command of the widget's device, while there is something to say. */
  readonly command?: 'running' | 'failed' | 'unsure'
  /** Which devices of the widget have a command on its way. */
  readonly running?: readonly number[]
  /** The temperature being asked for, while the stepper is still being pressed. */
  readonly aimed?: number
}

/** The drawing a tile has in these cells: as high as it can be, never higher than them. */
export const drawingSize = ({ w, h }: GridSize, highest: number): GridSize => ({
  w,
  h: Math.min(h, highest),
})
