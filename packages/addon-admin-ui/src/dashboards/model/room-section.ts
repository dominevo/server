/** A section made from a room: a plain copy, so what the room does later does not change it. */
import type { TileLocation, TileSections } from '@dominevo/types'
import type { DashboardSection, DashboardWidget, DashboardWidgetLook } from '@dominevo/types/client'
import { newId } from './new-id'

/** Its name, its state and its buttons, or no buttons where the device has none. */
const DEVICE_LOOK = { style: 'control' } as const satisfies DashboardWidgetLook
const CAMERA_LOOK = { style: 'image' } as const satisfies DashboardWidgetLook

/**
 * One widget for each device. A room lists a container in place of its children: its widget is on the
 * main child, which the hub names (the operator's own choice first), or on the container when it has
 * none.
 */
export function sectionFromRoom(
  room: TileLocation,
  { cameras, containers }: Pick<TileSections, 'cameras' | 'containers'>,
): DashboardSection {
  const mainChildOf = new Map(
    containers.map(({ id, primaryChildId }) => [id, primaryChildId ?? id] as const),
  )
  const mainChildren = new Set(mainChildOf.values())
  const folded = new Set(
    containers.flatMap(({ childIds }) => childIds.filter((id) => !mainChildren.has(id))),
  )
  const deviceIds = new Set(
    room.deviceIds.filter((id) => !folded.has(id)).map((id) => mainChildOf.get(id) ?? id),
  )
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
    widgets: [...deviceIds].map(widgetOf),
  }
}
