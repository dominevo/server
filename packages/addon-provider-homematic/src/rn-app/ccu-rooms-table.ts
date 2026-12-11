/**
 * ccu-rooms-table — the Rooms section's table as a headless definition: one row per room, searched by its
 * name and channel names, ordered by name. Pure (no React, no host module).
 */
import type { TableDefinition, TableSortState } from '@dominevo/ui-library/headless'
import type { CcuRoom } from '../ccu/ccu-schemas.js'
import { endpointLabel } from '../ui/link-labels.js'

export const ROOM_DEFAULT_SORT: TableSortState = { columnKey: 'name', dir: 'asc' }

export interface RoomTableLabels {
  readonly name: string
  readonly channels: string
  readonly heating: string
  readonly channelsText: (count: number) => string
  /** The heating a room holds, as text; `null` when it holds none. */
  readonly heatingText: (room: CcuRoom) => string | null
  readonly heatingCount: (room: CcuRoom) => number
}

export function buildRoomTable(labels: RoomTableLabels): TableDefinition<CcuRoom> {
  return {
    rowKey: (room) => room.id,
    defaultSort: ROOM_DEFAULT_SORT,
    searchFields: [
      { id: 'name', text: (room) => room.name },
      { id: 'channels', text: (room) => room.channels.map(endpointLabel).join(' ') },
    ],
    columns: [
      {
        id: 'name',
        label: labels.name,
        mobile: 'primary',
        sortable: true,
        text: (room) => room.name,
        value: (room) => room.name.toLowerCase(),
      },
      {
        id: 'channels',
        label: labels.channels,
        mobile: 'detail',
        sortable: true,
        text: (room) => labels.channelsText(room.channels.length),
        value: (room) => room.channels.length,
      },
      {
        id: 'heating',
        label: labels.heating,
        mobile: 'detail',
        sortable: true,
        text: (room) => labels.heatingText(room),
        value: (room) => labels.heatingCount(room),
      },
    ],
  }
}
