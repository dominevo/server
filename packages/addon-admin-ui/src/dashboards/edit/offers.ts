/** The widgets a person can add, and which devices each is for. */
import { type DeviceSearchRequires, DeviceType } from '@dominevo/types'
import type { CoreWidgetId } from '@dominevo/types/client'
import type { WidgetMetadataEntry, WidgetRegistry } from '@dominevo/ui-library'
import {
  Activity,
  BatteryMedium,
  Calculator,
  CalendarDays,
  Cctv,
  ChartLine,
  Clock,
  CloudSun,
  Lamp,
  LayoutPanelTop,
  Lightbulb,
  ListFilter,
  type LucideIcon,
  Music,
  Play,
  ScanEye,
  Sofa,
  StickyNote,
  Users,
  Wrench,
  Zap,
} from 'lucide-react'
import type { GridSize } from '../model/layout'
import { addonDefaultSize } from '../widgets/addon-widths'
import { CORE_WIDGETS } from '../widgets/registry'
import { readAddonWidget } from '../widgets/use-addon-widgets'
import { type Config, START_LIST } from './auto-draft'
import { deviceKindsOf } from './device-kinds'
import { START_VALUE } from './value-draft'

export interface CoreOffer {
  readonly source: 'core'
  readonly id: CoreWidgetId
  readonly icon: LucideIcon
  /** The picker shows these only; without it, every device. */
  readonly deviceTypes?: readonly string[]
  /** The picker leaves these out. */
  readonly excludeTypes?: readonly string[]
  /** The picker shows the devices that have this only. */
  readonly requires?: DeviceSearchRequires
  /** It is of a room, which is asked before it is added. */
  readonly needsRoom?: boolean
  /** The hub gives what it draws to admins only. */
  readonly adminOnly?: boolean
  /**
   * Only for the ones on pages already, which are drawn and set as ever: today a device is added as
   * one, and what these are is one of its styles.
   */
  readonly placedOnly?: boolean
}

export interface AddonOffer {
  readonly source: 'addon'
  /** `<addon>/<widget>`: never the id of a core one, which has no slash. */
  readonly id: string
  readonly size: GridSize
  readonly needsDevice: boolean
  readonly deviceTypes?: readonly string[]
}

export type WidgetOffer = CoreOffer | AddonOffer

/** In the order of the catalogue. */
export const CORE_OFFERS: readonly CoreOffer[] = [
  { source: 'core', id: 'device-tile', icon: Lightbulb },
  { source: 'core', id: 'camera', icon: Cctv, deviceTypes: [DeviceType.Camera] },
  {
    source: 'core',
    id: 'sensor-chart',
    icon: ChartLine,
    deviceTypes: [DeviceType.Sensor],
    placedOnly: true,
  },
  {
    source: 'core',
    id: 'battery',
    icon: BatteryMedium,
    requires: { caps: ['battery'] },
    placedOnly: true,
  },
  { source: 'core', id: 'energy', icon: Zap, deviceTypes: [DeviceType.EnergySystem] },
  {
    source: 'core',
    id: 'scene-button',
    icon: Play,
    // A scene reaches the hub as a button.
    deviceTypes: [DeviceType.Script, DeviceType.Automation, DeviceType.Button],
    placedOnly: true,
  },
  {
    source: 'core',
    id: 'media-player',
    icon: Music,
    deviceTypes: [DeviceType.MediaPlayer],
    placedOnly: true,
  },
  {
    source: 'core',
    id: 'device-card',
    icon: LayoutPanelTop,
    // A camera has a widget of its own.
    excludeTypes: [DeviceType.Camera],
    placedOnly: true,
  },
  { source: 'core', id: 'camera-events', icon: ScanEye, deviceTypes: [DeviceType.Camera] },
  { source: 'core', id: 'auto-list', icon: ListFilter, adminOnly: true },
  { source: 'core', id: 'computed-value', icon: Calculator, adminOnly: true },
  { source: 'core', id: 'agenda', icon: CalendarDays },
  { source: 'core', id: 'weather', icon: CloudSun },
  { source: 'core', id: 'room', icon: Sofa, needsRoom: true },
  { source: 'core', id: 'room-lights', icon: Lamp, needsRoom: true },
  { source: 'core', id: 'people', icon: Users },
  { source: 'core', id: 'attention', icon: Wrench },
  { source: 'core', id: 'system', icon: Activity, adminOnly: true },
  { source: 'core', id: 'clock', icon: Clock },
  { source: 'core', id: 'note', icon: StickyNote },
]

export const offersFor = (isAdmin: boolean): readonly CoreOffer[] =>
  CORE_OFFERS.filter((offer) => offer.placedOnly !== true && (isAdmin || offer.adminOnly !== true))

export function addonOffer(entry: WidgetMetadataEntry): AddonOffer {
  const deviceTypes = deviceKindsOf(entry)
  return {
    source: 'addon',
    id: entry.widgetId,
    size: addonDefaultSize(entry),
    needsDevice: entry.requires.deviceContext,
    ...(deviceTypes && { deviceTypes }),
  }
}

export const coreOfferOf = (id: string): CoreOffer | undefined =>
  CORE_OFFERS.find((offer) => offer.id === id)

export function offerOf(id: string, registry: WidgetRegistry | null): WidgetOffer | undefined {
  const core = coreOfferOf(id)
  if (core) return core
  const read = readAddonWidget(registry, id)
  return read.status === 'ok' ? addonOffer(read.entry) : undefined
}

export const sizeOf = (offer: WidgetOffer): GridSize =>
  offer.source === 'addon' ? offer.size : CORE_WIDGETS[offer.id].defaultSize

/** What it shows is asked before it is added: an empty one would say nothing. */
export function startConfigOf({ id }: WidgetOffer): Config | undefined {
  if (id === 'auto-list') return START_LIST
  return id === 'computed-value' ? START_VALUE : undefined
}

/** Which device it is for is asked before it is added. */
export const needsDevice = (offer: WidgetOffer): boolean =>
  offer.source === 'addon' ? offer.needsDevice : CORE_WIDGETS[offer.id].devices !== 'none'

/** How it looks is asked with its device, and shown before it is added. */
export const needsStyle = ({ id }: WidgetOffer): boolean => id === 'device-tile'

export const needsRoom = (offer: WidgetOffer): boolean =>
  offer.source === 'core' && offer.needsRoom === true
