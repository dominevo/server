import type { DashboardWidget } from '@dominevo/types/client'

export interface CoreWidgetProps {
  readonly widget: DashboardWidget
}

/** The text of a setting; anything else stored there reads as not set. */
export function textSetting(widget: DashboardWidget, key: string): string | undefined {
  const value = widget.config[key]
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}
