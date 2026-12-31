/** What the sentence of a page is about: the devices of the widgets this screen shows. Pure. */
import type { DashboardWidget, PageLayout } from '@dominevo/types/client'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { type Rooms, roomIdOf } from '../../dashboards/data/rooms'

export interface SentenceScope {
  readonly deviceIds: readonly number[]
  /** A room of the page could not be read. */
  readonly unread: boolean
  /** No widget shows a room as one of several: the page is of one place. */
  readonly readings: boolean
}

/** `null` while a room of the page is still being read: a part of the page is not the page. */
export function sentenceScope(
  layout: PageLayout,
  byId: ReadonlyMap<string, DashboardWidget>,
  rooms: Rooms,
  tileOf: (deviceId: number) => TileRead,
): SentenceScope | null {
  const shown = layout.sections.flatMap((section) =>
    section.widgets.flatMap(({ id }) => byId.get(id) ?? []),
  )
  const ids = new Set<number>()
  let unread = false
  for (const widget of shown) {
    for (const id of widget.devices) ids.add(id)
    const roomId = roomIdOf(widget)
    if (roomId === undefined) continue
    const room = rooms.readOf(roomId)
    if (room.status === 'pending') return null
    if (room.status === 'failed' || room.status === 'needs-update') unread = true
    if (room.status !== 'ok') continue
    // A widget of the lights of a room shows its lights, and nothing else of it.
    const lightsOnly = widget.widgetId === 'room-lights'
    for (const id of room.room.deviceIds) {
      const read = tileOf(id)
      if (!lightsOnly || (read.status === 'ok' && read.tile.kind === 'light')) ids.add(id)
      else if (read.status === 'pending') return null
    }
  }
  const readings = !shown.some((widget) => widget.widgetId === 'room')
  return { deviceIds: [...ids], unread, readings }
}
