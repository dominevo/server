/** The widgets a person can add, and which devices each is for. */
import { DeviceType } from '@dominevo/types'
import type { CoreWidgetId } from '@dominevo/types/client'
import type { WidgetMetadataEntry, WidgetRegistry } from '@dominevo/ui-library'
import {
  CalendarDays,
  Cctv,
  ChartLine,
  Clock,
  LayoutPanelTop,
  Lightbulb,
  type LucideIcon,
  Music,
  Play,
  ScanEye,
  StickyNote,
} from 'lucide-react'
import type { GridSize } from '../model/layout'
import { addonDefaultSize } from '../widgets/addon-widths'
import { CORE_WIDGETS } from '../widgets/registry'
import { readAddonWidget } from '../widgets/use-addon-widgets'
import { deviceKindsOf } from './device-kinds'

export interface CoreOffer {
  readonly source: 'core'
  readonly id: CoreWidgetId
  readonly icon: LucideIcon
  /** The picker shows these only; without it, every device. */
  readonly deviceTypes?: readonly string[]
  /** The picker leaves these out. */
  readonly excludeTypes?: readonly string[]
  /** The hub gives what it draws to admins only. */
  readonly adminOnly?: boolean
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
    adminOnly: true,
  },
  {
    source: 'core',
    id: 'scene-button',
    icon: Play,
    // A scene reaches the hub as a button.
    deviceTypes: [DeviceType.Script, DeviceType.Automation, DeviceType.Button],
  },
  { source: 'core', id: 'media-player', icon: Music, deviceTypes: [DeviceType.MediaPlayer] },
  {
    source: 'core',
    id: 'device-card',
    icon: LayoutPanelTop,
    // A camera has a widget of its own.
    excludeTypes: [DeviceType.Camera],
    adminOnly: true,
  },
  { source: 'core', id: 'camera-events', icon: ScanEye, deviceTypes: [DeviceType.Camera] },
  { source: 'core', id: 'agenda', icon: CalendarDays },
  { source: 'core', id: 'clock', icon: Clock },
  { source: 'core', id: 'note', icon: StickyNote },
]

export const offersFor = (isAdmin: boolean): readonly CoreOffer[] =>
  CORE_OFFERS.filter((offer) => isAdmin || offer.adminOnly !== true)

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

/** The flows of a whole house do not fit where the card of one device does. */
const ENERGY_CARD: GridSize = { w: 6, h: 7 }

/** `deviceType` once it is known: some cards are larger than others. */
export function sizeOf(offer: WidgetOffer, deviceType?: string): GridSize {
  if (offer.source === 'addon') return offer.size
  const energy = offer.id === 'device-card' && deviceType === DeviceType.EnergySystem
  return energy ? ENERGY_CARD : CORE_WIDGETS[offer.id].defaultSize
}

/** Which device it is for is asked before it is added. */
export const needsDevice = (offer: WidgetOffer): boolean =>
  offer.source === 'core' ? CORE_WIDGETS[offer.id].devices !== 'none' : offer.needsDevice
