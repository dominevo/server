/** A section made from a room: a plain copy, so what the room does later does not change it. */
import type { TileLocation, TileSections } from '@dominevo/types'
import type { DashboardSection, DashboardWidget, DashboardWidgetLook } from '@dominevo/types/client'
import { newId } from './new-id'

/** Its name, its state and its buttons, or no buttons where the device has none. */
const ROOM_LOOK = { style: 'control' } as const satisfies DashboardWidgetLook

/** One widget for each device; a container is listed in place of its children, so it gets one too. */
export function sectionFromRoom(
  room: TileLocation,
  { cameras, containers }: Pick<TileSections, 'cameras' | 'containers'>,
): DashboardSection {
  const folded = new Set(containers.flatMap((container) => container.childIds))
  const widgetOf = (deviceId: number): DashboardWidget => ({
    id: newId(),
    source: 'core',
    widgetId: cameras.includes(deviceId) ? 'camera' : 'device-tile',
    devices: [deviceId],
    config: {},
    ...(!cameras.includes(deviceId) && { look: ROOM_LOOK }),
  })
  return {
    id: newId(),
    title: room.name,
    icon: room.icon,
    widgets: [...new Set(room.deviceIds)].filter((id) => !folded.has(id)).map(widgetOf),
  }
}
