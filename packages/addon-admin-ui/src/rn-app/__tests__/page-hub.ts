/** A hub with one dashboard of one page, whose widgets and device tiles a spec sets. */
import type { DeviceTile, TileContainer } from '@dominevo/types'
import type { DashboardPage, DashboardWidget } from '@dominevo/types/client'
import { at, pos, widget } from '../../dashboards/__fixtures__/documents'
import { host } from './host-stubs/viewer-kit'

export interface PageHub {
  widgets: readonly DashboardWidget[]
  readonly tiles: Map<number, DeviceTile>
  containers: readonly TileContainer[]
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
const pageOf = (widgets: readonly DashboardWidget[], { w, h }: Cells): DashboardPage => ({
  id: 'pageone1',
  title: 'Home',
  sections: [{ id: 'sectionone', title: '', widgets: [...widgets] }],
  layouts: {
    phone: {
      sections: [
        pos(
          'sectionone',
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

const META = { ownerUserId: 'u', access: 'owner', revision: 1, updatedAt: 1 }

export function servePage(
  tiles: readonly DeviceTile[],
  widgets?: readonly DashboardWidget[],
  cells: Cells = SMALL,
): PageHub {
  const hub: PageHub = {
    tiles: new Map(tiles.map((one) => [one.authority, one])),
    widgets: widgets ?? tiles.map((one) => deviceWidget(one.authority)),
    containers: [],
    room: [],
    asked: [],
  }
  host.answers.set('dashboards.list', () => [
    { ...META, id: 'home', title: 'Home', pages: [{ id: 'pageone1', title: 'Home' }] },
  ])
  host.answers.set('dashboards.get', () => ({
    status: 'ok',
    dashboard: {
      ...META,
      id: 'home',
      updatedBy: 'u',
      content: { version: 1, title: 'Home', pages: [pageOf(hub.widgets, cells)] },
    },
  }))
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
