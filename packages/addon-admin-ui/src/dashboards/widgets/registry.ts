/** The core widgets this version draws, and what each accepts. */
import { type CoreWidgetId, CoreWidgetIdSchema, type DashboardWidget } from '@dominevo/types/client'
import type { ComponentType } from 'react'
import { z } from 'zod'
import { ATTENTION_SHOWS } from '../model/attention'
import type { GridSize } from '../model/layout'
import { SYSTEM_VIEWS } from '../model/system'
import { CORE_WIDGET_DEVICES } from '../model/widget-name'
import { PLAIN_START } from '../model/widget-start'
import { AgendaWidget } from './AgendaWidget'
import { AttentionWidget } from './AttentionWidget'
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
import { SystemWidget } from './SystemWidget'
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
  /** It draws no name and no icon of a choice, and a press on it is its own: no look is asked for it. */
  readonly plain?: true
  /** The settings it reads; a stored config may hold more, which is kept. */
  readonly configSchema: z.ZodObject
}

const TITLE = { title: z.string().max(120).optional() }

const size = (w: number, h: number): GridSize => ({ w, h })

export const CORE_WIDGETS: Readonly<Record<CoreWidgetId, CoreWidgetDefinition>> = {
  'device-tile': {
    component: DeviceTileWidget,
    devices: CORE_WIDGET_DEVICES['device-tile'],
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
    devices: CORE_WIDGET_DEVICES['camera'],
    usualTap: 'own',
    named: true,
    icon: null,
    sizes: [size(2, 1), size(4, 2), size(6, 3)],
    defaultSize: size(4, 2),
    configSchema: z.object({ ...TITLE, fit: z.enum(['cover', 'contain']).optional() }),
  },
  'sensor-chart': {
    component: SensorChartWidget,
    devices: CORE_WIDGET_DEVICES['sensor-chart'],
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
    devices: CORE_WIDGET_DEVICES['battery'],
    usualTap: 'card',
    named: true,
    icon: 'widget',
    sizes: [size(2, 1), size(2, 2), size(4, 2)],
    defaultSize: size(2, 2),
    configSchema: z.object(TITLE),
  },
  energy: {
    component: EnergyWidget,
    devices: CORE_WIDGET_DEVICES['energy'],
    usualTap: 'card',
    named: true,
    icon: 'device',
    sizes: [size(4, 2), size(6, 2)],
    defaultSize: size(4, 2),
    configSchema: z.object(TITLE),
  },
  'scene-button': {
    component: SceneButtonWidget,
    devices: CORE_WIDGET_DEVICES['scene-button'],
    usualTap: 'card',
    named: true,
    icon: 'device',
    sizes: [size(2, 1), size(3, 1)],
    defaultSize: size(2, 1),
    configSchema: z.object(TITLE),
  },
  'media-player': {
    component: MediaPlayerWidget,
    devices: CORE_WIDGET_DEVICES['media-player'],
    usualTap: 'card',
    named: true,
    icon: 'device',
    sizes: [size(3, 1), size(4, 1), size(4, 2), size(4, 3)],
    defaultSize: size(4, 1),
    configSchema: z.object(TITLE),
  },
  'device-card': {
    component: DeviceCardWidget,
    devices: CORE_WIDGET_DEVICES['device-card'],
    usualTap: 'card',
    named: true,
    icon: null,
    sizes: [size(4, 3), size(4, 4), size(4, 5), size(4, 6), size(6, 4), size(6, 11)],
    defaultSize: size(4, 4),
    configSchema: z.object(TITLE),
  },
  'camera-events': {
    component: CameraEventsWidget,
    devices: CORE_WIDGET_DEVICES['camera-events'],
    usualTap: 'own',
    named: true,
    icon: 'widget',
    sizes: [size(4, 2), size(4, 3), size(6, 3), size(4, 4)],
    defaultSize: size(4, 3),
    configSchema: z.object(TITLE),
  },
  'auto-list': {
    component: AutoListWidget,
    devices: CORE_WIDGET_DEVICES['auto-list'],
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
    devices: CORE_WIDGET_DEVICES['computed-value'],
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
    devices: CORE_WIDGET_DEVICES['agenda'],
    usualTap: 'own',
    named: true,
    icon: 'widget',
    sizes: [size(4, 2), size(4, 3), size(6, 3), size(4, 4)],
    defaultSize: PLAIN_START.agenda,
    configSchema: z.object({ ...TITLE, calendarIds: z.array(z.string()).optional() }),
  },
  weather: {
    component: WeatherWidget,
    devices: CORE_WIDGET_DEVICES['weather'],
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
    devices: CORE_WIDGET_DEVICES['room'],
    usualTap: 'own',
    named: true,
    icon: 'widget',
    sizes: [size(4, 2), size(6, 2)],
    defaultSize: size(4, 2),
    configSchema: z.object({ ...TITLE, roomId: z.string().optional() }),
  },
  'room-lights': {
    component: RoomLightsWidget,
    devices: CORE_WIDGET_DEVICES['room-lights'],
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
    devices: CORE_WIDGET_DEVICES['people'],
    usualTap: 'own',
    // How many are at home stands where the name of the others is.
    named: false,
    icon: null,
    sizes: [size(4, 1), size(6, 1)],
    defaultSize: PLAIN_START.people,
    configSchema: z.object({ ...TITLE, homePlaceId: z.string().optional() }),
  },
  clock: {
    component: ClockWidget,
    devices: CORE_WIDGET_DEVICES['clock'],
    usualTap: 'own',
    named: false,
    icon: null,
    sizes: [size(2, 1), size(4, 1), size(6, 1)],
    defaultSize: PLAIN_START.clock,
    configSchema: z.object({ ...TITLE, timeZone: z.string().optional() }),
  },
  note: {
    component: NoteWidget,
    devices: CORE_WIDGET_DEVICES['note'],
    usualTap: 'own',
    named: false,
    icon: null,
    sizes: [size(2, 1), size(4, 1), size(4, 2), size(6, 1)],
    defaultSize: size(4, 1),
    configSchema: z.object({ ...TITLE, text: z.string().optional() }),
  },
  attention: {
    component: AttentionWidget,
    devices: CORE_WIDGET_DEVICES['attention'],
    usualTap: 'own',
    named: false,
    icon: null,
    sizes: [size(1, 1), size(2, 1), size(2, 2), size(4, 1), size(4, 2), size(4, 4)],
    defaultSize: PLAIN_START.attention,
    configSchema: z.object({
      ...TITLE,
      show: z.enum(ATTENTION_SHOWS).optional(),
      batteryPercent: z.number().int().min(1).max(99).optional(),
    }),
  },
  system: {
    component: SystemWidget,
    devices: CORE_WIDGET_DEVICES['system'],
    usualTap: 'own',
    named: false,
    icon: null,
    plain: true,
    sizes: [size(1, 1), size(2, 1), size(2, 2), size(4, 1), size(4, 2), size(4, 4)],
    defaultSize: PLAIN_START.system,
    configSchema: z.object({ view: z.enum(SYSTEM_VIEWS).optional() }),
  },
}

/** `null` for a widget this version does not draw: from an addon, or from a newer hub. */
export function coreWidgetOf(widget: DashboardWidget): CoreWidgetDefinition | null {
  if (widget.source !== 'core') return null
  const id = CoreWidgetIdSchema.safeParse(widget.widgetId)
  if (!id.success) return null
  return CORE_WIDGETS[id.data]
}
