import type { DashboardWidget } from '@dominevo/types/client'

export interface CoreWidgetProps {
  readonly widget: DashboardWidget
}

/** The text of a setting; anything else stored there reads as not set. */
export function textSetting(widget: DashboardWidget, key: string): string | undefined {
  const value = widget.config[key]
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** The texts of a setting that is a list; anything else in it is passed over. */
export function listSetting(widget: DashboardWidget, key: string): readonly string[] {
  const value = widget.config[key]
  return Array.isArray(value) ? value.filter((one) => typeof one === 'string') : []
}
