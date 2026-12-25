/** The core widgets this version draws, and what each accepts. */
import { type CoreWidgetId, CoreWidgetIdSchema, type DashboardWidget } from '@dominevo/types/client'
import type { ComponentType } from 'react'
import { z } from 'zod'
import type { GridSize } from '../model/layout'
import { CameraWidget } from './CameraWidget'
import { DeviceTileWidget } from './DeviceTileWidget'
import { MediaPlayerWidget } from './MediaPlayerWidget'
import { SceneButtonWidget } from './SceneButtonWidget'
import { SensorChartWidget } from './SensorChartWidget'
import type { CoreWidgetProps } from './widget-props'

export interface CoreWidgetDefinition {
  readonly component: ComponentType<CoreWidgetProps>
  /** The sizes offered when it is added, in cells; it can be drawn at any size. */
  readonly sizes: readonly GridSize[]
  readonly defaultSize: GridSize
  /** It draws the icon of its device, which can be another one. */
  readonly hasIcon: boolean
  /** The settings it reads; a stored config may hold more, which is kept. */
  readonly configSchema: z.ZodObject
}

const TITLE = { title: z.string().max(120).optional() }

const size = (w: number, h: number): GridSize => ({ w, h })

/** The core widgets the page draws; one the schema knows and this list leaves out reads as "needs an update". */
export type DrawnWidgetId = Exclude<
  CoreWidgetId,
  'device-card' | 'camera-events' | 'agenda' | 'clock' | 'note'
>

export const CORE_WIDGETS: Readonly<Record<DrawnWidgetId, CoreWidgetDefinition>> = {
  'device-tile': {
    component: DeviceTileWidget,
    hasIcon: true,
    sizes: [size(2, 1), size(3, 1), size(4, 1), size(4, 2)],
    // Two beside each other in half a page, whatever the size of the page.
    defaultSize: size(2, 1),
    configSchema: z.object(TITLE),
  },
  camera: {
    component: CameraWidget,
    hasIcon: false,
    sizes: [size(2, 1), size(4, 2), size(6, 3)],
    defaultSize: size(4, 2),
    configSchema: z.object({ ...TITLE, fit: z.enum(['cover', 'contain']).optional() }),
  },
  'sensor-chart': {
    component: SensorChartWidget,
    hasIcon: false,
    sizes: [size(4, 1), size(4, 2), size(6, 1), size(6, 2)],
    defaultSize: size(4, 1),
    configSchema: z.object({ ...TITLE, series: z.string().optional() }),
  },
  'scene-button': {
    component: SceneButtonWidget,
    hasIcon: true,
    sizes: [size(2, 1), size(3, 1)],
    defaultSize: size(2, 1),
    configSchema: z.object(TITLE),
  },
  'media-player': {
    component: MediaPlayerWidget,
    hasIcon: true,
    sizes: [size(3, 1), size(4, 1), size(4, 2)],
    defaultSize: size(4, 1),
    configSchema: z.object(TITLE),
  },
}

/** `null` for a widget this version does not draw: from an addon, or from a newer hub. */
export function coreWidgetOf(widget: DashboardWidget): CoreWidgetDefinition | null {
  if (widget.source !== 'core') return null
  const id = CoreWidgetIdSchema.safeParse(widget.widgetId)
  if (!id.success) return null
  const drawn: Readonly<Partial<Record<CoreWidgetId, CoreWidgetDefinition>>> = CORE_WIDGETS
  return drawn[id.data] ?? null
}
