/** The widgets a person can add, and which devices each is for. */
import { DeviceType } from '@dominevo/types'
import type { CoreWidgetId } from '@dominevo/types/client'
import { Cctv, ChartLine, Lightbulb, type LucideIcon, Music, Play } from 'lucide-react'

export interface WidgetOffer {
  readonly id: CoreWidgetId
  readonly icon: LucideIcon
  /** The picker shows these only; without it, every device. */
  readonly deviceTypes?: readonly string[]
  /** The hub gives what it draws to admins only. */
  readonly adminOnly?: boolean
}

/** In the order of the catalogue. */
export const WIDGET_OFFERS: readonly WidgetOffer[] = [
  { id: 'device-tile', icon: Lightbulb },
  { id: 'camera', icon: Cctv, deviceTypes: [DeviceType.Camera] },
  { id: 'sensor-chart', icon: ChartLine, deviceTypes: [DeviceType.Sensor], adminOnly: true },
  {
    id: 'scene-button',
    icon: Play,
    // A scene reaches the hub as a button.
    deviceTypes: [DeviceType.Script, DeviceType.Automation, DeviceType.Button],
  },
  { id: 'media-player', icon: Music, deviceTypes: [DeviceType.MediaPlayer] },
]

export const offersFor = (isAdmin: boolean): readonly WidgetOffer[] =>
  WIDGET_OFFERS.filter((offer) => isAdmin || offer.adminOnly !== true)

export const offerOf = (id: string): WidgetOffer | undefined =>
  WIDGET_OFFERS.find((offer) => offer.id === id)
