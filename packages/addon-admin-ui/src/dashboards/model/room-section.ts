/** A section made from a room: a plain copy, so what the room does later does not change it. */
import type { TileLocation, TileSections } from '@dominevo/types'
import type { DashboardSection, DashboardWidget, DashboardWidgetLook } from '@dominevo/types/client'
import { newId } from './new-id'

/** Its name, its state and its buttons, or no buttons where the device has none. */
const DEVICE_LOOK = { style: 'control' } as const satisfies DashboardWidgetLook
const CAMERA_LOOK = { style: 'image' } as const satisfies DashboardWidgetLook

/** One widget for each device; a container is listed in place of its children, so it gets one too. */
export function sectionFromRoom(
  room: TileLocation,
  { cameras, containers }: Pick<TileSections, 'cameras' | 'containers'>,
): DashboardSection {
  const folded = new Set(containers.flatMap((container) => container.childIds))
  const widgetOf = (deviceId: number): DashboardWidget => {
    const isCamera = cameras.includes(deviceId)
    return {
      id: newId(),
      source: 'core',
      widgetId: isCamera ? 'camera' : 'device-tile',
      devices: [deviceId],
      config: {},
      look: isCamera ? CAMERA_LOOK : DEVICE_LOOK,
    }
  }
  return {
    id: newId(),
    title: room.name,
    icon: room.icon,
    widgets: [...new Set(room.deviceIds)].filter((id) => !folded.has(id)).map(widgetOf),
  }
}
