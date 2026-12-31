import type { DashboardWidget } from '@dominevo/types/client'
import type { GridSize } from '../model/layout'

export interface CoreWidgetProps {
  readonly widget: DashboardWidget
}

/** For a widget that changes its form with its size. */
export interface SizedWidgetProps extends CoreWidgetProps {
  /** In cells. */
  readonly size: GridSize
}

/** What a setting holds; anything else stored there reads as not set. */
export { listSetting, textSetting } from '../model/widget-name'
