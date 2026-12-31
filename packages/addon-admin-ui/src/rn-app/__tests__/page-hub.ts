/** A hub with one dashboard of one page, whose widgets and device tiles a spec sets. */
import type { DeviceTile, TileContainer } from '@dominevo/types'
import type { DashboardChip, DashboardPage, DashboardWidget } from '@dominevo/types/client'
import { at, pos, widget } from '../../dashboards/__fixtures__/documents'
import { host } from './host-stubs/viewer-kit'

export interface PageHub {
  widgets: readonly DashboardWidget[]
  /** A second page, "Upstairs", and a second dashboard, "Garage", with the same widgets. */
  more: readonly DashboardWidget[]
  readonly tiles: Map<number, DeviceTile>
  containers: readonly TileContainer[]
  /** The stored background of the first page. */
  background?: string
  /** The chips of the first page. */
  chips: readonly DashboardChip[]
  /** The devices of the one room there is. */
  room: readonly number[]
  /** The ids every `getTiles` asked for. */
  readonly asked: number[]
}

export interface Cells {
  readonly w: number
  readonly h: number
}

/** A row holds two of these, or one. */
const SMALL: Cells = { w: 2, h: 1 }
const pageOf = (
  widgets: readonly DashboardWidget[],
  { w, h }: Cells,
  id = 'pageone1',
  title = 'Home',
  chips: readonly DashboardChip[] = [],
): DashboardPage => ({
  id,
  title,
  ...(chips.length > 0 && { chips: [...chips] }),
  sections: [{ id: `section${id}`, title: '', widgets: [...widgets] }],
  layouts: {
    phone: {
      sections: [
        pos(
          `section${id}`,
          0,
          0,
          4,
          ...widgets.map((one, i) =>
            at(one.id, (i % (4 / w)) * w, Math.floor(i / (4 / w)) * h, w, h),
          ),
        ),
      ],
    },
  },
})

export const deviceWidget = (deviceId: number): DashboardWidget =>
  widget(`widget${String(deviceId).padStart(3, '0')}`, 'device-tile', [deviceId])

/** The same device on a second page: a widget of its own. */
export const againWidget = (deviceId: number): DashboardWidget =>
  widget(`second${String(deviceId).padStart(3, '0')}`, 'device-tile', [deviceId])

const META = { ownerUserId: 'u', access: 'owner', revision: 1, updatedAt: 1 }

export function servePage(
  tiles: readonly DeviceTile[],
  widgets?: readonly DashboardWidget[],
  cells: Cells = SMALL,
): PageHub {
  const hub: PageHub = {
    tiles: new Map(tiles.map((one) => [one.authority, one])),
    widgets: widgets ?? tiles.map((one) => deviceWidget(one.authority)),
    more: [],
    containers: [],
    chips: [],
    room: [],
    asked: [],
  }
  const pages = (): readonly DashboardPage[] => [
    {
      ...pageOf(hub.widgets, cells, 'pageone1', 'Home', hub.chips),
      ...(hub.background !== undefined && { background: hub.background }),
    },
    ...(hub.more.length === 0 ? [] : [pageOf(hub.more, cells, 'pagetwo2', 'Upstairs')]),
  ]
  const summary = (id: string, title: string) => ({
    ...META,
    id,
    title,
    pages: pages().map((page) => ({ id: page.id, title: page.title })),
  })
  host.answers.set('dashboards.list', () => [
    summary('home', 'Home'),
    ...(hub.more.length === 0 ? [] : [summary('garage', 'Garage')]),
  ])
  host.answers.set('dashboards.get', (input) => {
    const id = String(Reflect.get(Object(input), 'id'))
    return {
      status: 'ok',
      dashboard: {
        ...META,
        id,
        updatedBy: 'u',
        content: { version: 1, title: id === 'home' ? 'Home' : 'Garage', pages: pages() },
      },
    }
  })
  host.answers.set('deviceTiles.getTiles', (input) => {
    const ids: readonly number[] = Reflect.get(Object(input), 'deviceIds')
    hub.asked.push(...ids)
    return {
      unchanged: false,
      revision: String(Math.random()),
      tiles: ids.map((id) => hub.tiles.get(id) ?? null),
    }
  })
  host.answers.set('deviceTiles.listSections', () => ({
    cameras: [],
    devices: [],
    locations: [{ id: 'room1', name: 'Living room', icon: 'sofa', deviceIds: [...hub.room] }],
    containers: [...hub.containers],
  }))
  return hub
}
