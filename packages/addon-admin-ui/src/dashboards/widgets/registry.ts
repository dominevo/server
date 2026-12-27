/** The core widgets this version draws, and what each accepts. */
import { type CoreWidgetId, CoreWidgetIdSchema, type DashboardWidget } from '@dominevo/types/client'
import type { ComponentType } from 'react'
import { z } from 'zod'
import type { GridSize } from '../model/layout'
import { AgendaWidget } from './AgendaWidget'
import { AutoListWidget } from './AutoListWidget'
import { BatteryWidget } from './BatteryWidget'
import { CameraEventsWidget } from './CameraEventsWidget'
import { CameraWidget } from './CameraWidget'
import { ClockWidget } from './ClockWidget'
import { ComputedValueWidget } from './ComputedValueWidget'
import { DeviceCardWidget } from './DeviceCardWidget'
import { DeviceTileWidget } from './DeviceTileWidget'
import { EnergyWidget } from './EnergyWidget'
import { isLargeReading } from './large/ReadingTile'
import { MediaPlayerWidget } from './MediaPlayerWidget'
import { NoteWidget } from './NoteWidget'
import { PeopleWidget } from './PeopleWidget'
import { RoomLightsWidget } from './RoomLightsWidget'
import { RoomWidget } from './RoomWidget'
import { SceneButtonWidget } from './SceneButtonWidget'
import { SensorChartWidget } from './SensorChartWidget'
import { WeatherWidget } from './WeatherWidget'
import type { SizedWidgetProps } from './widget-props'

export interface CoreWidgetDefinition {
  readonly component: ComponentType<SizedWidgetProps>
  /** The sizes offered when it is added, in cells; it can be drawn at any size. */
  readonly sizes: readonly GridSize[]
  readonly defaultSize: GridSize
  /** How many devices it is of. The first is asked for when it is added. */
  readonly devices: 'one' | 'many' | 'none'
  /** What a press on it does unless something else was chosen: `own` is what its component does. */
  readonly usualTap: 'card' | 'own'
  /** It always draws its name, which can be taken off. */
  readonly named: boolean
  /** The icon it draws, which can be another one: of its device, or its own. */
  readonly icon: 'device' | 'widget' | null
  /** The sizes it draws its icon at, when not at every one. */
  readonly iconAt?: (size: GridSize) => boolean
  /** The settings it reads; a stored config may hold more, which is kept. */
  readonly configSchema: z.ZodObject
}

const TITLE = { title: z.string().max(120).optional() }

const size = (w: number, h: number): GridSize => ({ w, h })

export const CORE_WIDGETS: Readonly<Record<CoreWidgetId, CoreWidgetDefinition>> = {
  'device-tile': {
    component: DeviceTileWidget,
    devices: 'one',
    usualTap: 'card',
    named: true,
    icon: 'device',
    // And the sizes of its large control, which depend on the device (`large/large-form.ts`).
    sizes: [size(1, 1), size(2, 1), size(3, 1), size(4, 1), size(4, 2)],
    // Two beside each other in half a page, whatever the size of the page.
    defaultSize: size(2, 1),
    configSchema: z.object({ ...TITLE, line: z.enum(['value', 'name']).optional() }),
  },
  camera: {
    component: CameraWidget,
    devices: 'one',
    usualTap: 'own',
    named: true,
    icon: null,
    sizes: [size(2, 1), size(4, 2), size(6, 3)],
    defaultSize: size(4, 2),
    configSchema: z.object({ ...TITLE, fit: z.enum(['cover', 'contain']).optional() }),
  },
  'sensor-chart': {
    component: SensorChartWidget,
    devices: 'one',
    usualTap: 'card',
    named: true,
    icon: 'device',
    iconAt: isLargeReading,
    sizes: [size(4, 1), size(6, 1), size(2, 2), size(4, 2), size(6, 2)],
    defaultSize: size(4, 1),
    configSchema: z.object({ ...TITLE, series: z.string().optional() }),
  },
  battery: {
    component: BatteryWidget,
    devices: 'one',
    usualTap: 'card',
    named: true,
    icon: 'widget',
    sizes: [size(2, 1), size(2, 2), size(4, 2)],
    defaultSize: size(2, 2),
    configSchema: z.object(TITLE),
  },
  energy: {
    component: EnergyWidget,
    devices: 'one',
    usualTap: 'card',
    named: true,
    icon: 'device',
    sizes: [size(4, 2), size(6, 2)],
    defaultSize: size(4, 2),
    configSchema: z.object(TITLE),
  },
  'scene-button': {
    component: SceneButtonWidget,
    devices: 'one',
    usualTap: 'card',
    named: true,
    icon: 'device',
    sizes: [size(2, 1), size(3, 1)],
    defaultSize: size(2, 1),
    configSchema: z.object(TITLE),
  },
  'media-player': {
    component: MediaPlayerWidget,
    devices: 'one',
    usualTap: 'card',
    named: true,
    icon: 'device',
    sizes: [size(3, 1), size(4, 1), size(4, 2), size(4, 3)],
    defaultSize: size(4, 1),
    configSchema: z.object(TITLE),
  },
  'device-card': {
    component: DeviceCardWidget,
    devices: 'one',
    usualTap: 'card',
    named: true,
    icon: null,
    sizes: [size(4, 3), size(4, 4), size(4, 5), size(4, 6), size(6, 4), size(6, 11)],
    defaultSize: size(4, 4),
    configSchema: z.object(TITLE),
  },
  'camera-events': {
    component: CameraEventsWidget,
    devices: 'many',
    usualTap: 'own',
    named: true,
    icon: 'widget',
    sizes: [size(4, 2), size(4, 3), size(6, 3), size(4, 4)],
    defaultSize: size(4, 3),
    configSchema: z.object(TITLE),
  },
  'auto-list': {
    component: AutoListWidget,
    devices: 'none',
    usualTap: 'own',
    named: true,
    icon: 'widget',
    sizes: [size(4, 2), size(4, 3), size(4, 4), size(4, 5), size(6, 3), size(6, 4)],
    defaultSize: size(4, 3),
    // The rule is judged where it is read, with what is wrong with it.
    configSchema: z.object({
      ...TITLE,
      rule: z.unknown(),
      sort: z.string(),
      limit: z.number(),
      empty: z.string(),
    }),
  },
  'computed-value': {
    component: ComputedValueWidget,
    devices: 'none',
    usualTap: 'own',
    named: true,
    icon: 'widget',
    sizes: [size(2, 1), size(3, 1), size(4, 1)],
    defaultSize: size(2, 1),
    // Judged as a whole where it is read, with what is wrong with it.
    configSchema: z.looseObject(TITLE),
  },
  agenda: {
    component: AgendaWidget,
    devices: 'none',
    usualTap: 'own',
    named: true,
    icon: 'widget',
    sizes: [size(4, 2), size(4, 3), size(6, 3), size(4, 4)],
    defaultSize: size(4, 3),
    configSchema: z.object({ ...TITLE, calendarIds: z.array(z.string()).optional() }),
  },
  weather: {
    component: WeatherWidget,
    devices: 'none',
    usualTap: 'own',
    named: true,
    icon: 'widget',
    sizes: [size(4, 2), size(6, 2)],
    defaultSize: size(4, 2),
    // The id of the place, never its name: one of somebody's own is theirs only.
    configSchema: z.object({ ...TITLE, placeId: z.string().optional() }),
  },
  room: {
    component: RoomWidget,
    devices: 'none',
    usualTap: 'own',
    named: true,
    icon: 'widget',
    sizes: [size(4, 2), size(6, 2)],
    defaultSize: size(4, 2),
    configSchema: z.object({ ...TITLE, roomId: z.string().optional() }),
  },
  'room-lights': {
    component: RoomLightsWidget,
    devices: 'none',
    usualTap: 'own',
    named: true,
    icon: 'widget',
    sizes: [size(4, 2), size(6, 2)],
    defaultSize: size(4, 2),
    // The id of the room, never its name nor its devices: they are read for whoever looks.
    configSchema: z.object({ ...TITLE, roomId: z.string().optional() }),
  },
  people: {
    component: PeopleWidget,
    devices: 'none',
    usualTap: 'own',
    // How many are at home stands where the name of the others is.
    named: false,
    icon: null,
    sizes: [size(4, 1), size(6, 1)],
    defaultSize: size(4, 1),
    configSchema: z.object({ ...TITLE, homePlaceId: z.string().optional() }),
  },
  clock: {
    component: ClockWidget,
    devices: 'none',
    usualTap: 'own',
    named: false,
    icon: null,
    sizes: [size(2, 1), size(4, 1), size(6, 1)],
    defaultSize: size(4, 1),
    configSchema: z.object({ ...TITLE, timeZone: z.string().optional() }),
  },
  note: {
    component: NoteWidget,
    devices: 'none',
    usualTap: 'own',
    named: false,
    icon: null,
    sizes: [size(2, 1), size(4, 1), size(4, 2), size(6, 1)],
    defaultSize: size(4, 1),
    configSchema: z.object({ ...TITLE, text: z.string().optional() }),
  },
}

/** `null` for a widget this version does not draw: from an addon, or from a newer hub. */
export function coreWidgetOf(widget: DashboardWidget): CoreWidgetDefinition | null {
  if (widget.source !== 'core') return null
  const id = CoreWidgetIdSchema.safeParse(widget.widgetId)
  if (!id.success) return null
  return CORE_WIDGETS[id.data]
}
