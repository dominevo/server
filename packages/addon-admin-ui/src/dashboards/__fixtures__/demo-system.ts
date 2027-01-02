/**
 * The tile of the administrators at every size, for the screenshots (`?dashboards=system`): the
 * summary, the nodes, the recordings and the storage of an invented house.
 */
import type {
  DashboardContent,
  DashboardSection,
  DashboardWidget,
  GridItem,
} from '@dominevo/types/client'
import { at, pos, widget } from './documents'

type Cell = readonly [id: string, view: string, place: GridItem]

const cell = (
  id: string,
  view: string,
  place: readonly [x: number, y: number, w: number, h: number],
): Cell => [id, view, at(id, ...place)]

const GROUPS: readonly (readonly [id: string, title: string, cells: readonly Cell[]])[] = [
  [
    'syssummary',
    'Summary',
    [
      cell('syssum42', 'system', [0, 0, 4, 2]),
      cell('syssum21', 'system', [0, 2, 2, 1]),
      cell('syssum11', 'system', [2, 2, 1, 1]),
      cell('sysclu11', 'cluster', [3, 2, 1, 1]),
      cell('syssum22', 'system', [0, 3, 2, 2]),
      cell('sysclu22', 'cluster', [2, 3, 2, 2]),
    ],
  ],
  [
    'syscluster',
    'Cluster',
    [
      cell('sysclu42', 'cluster', [0, 0, 4, 2]),
      cell('sysclu21', 'cluster', [0, 2, 2, 1]),
      cell('sysrec21', 'recordings', [2, 2, 2, 1]),
      cell('syssto21', 'storage', [0, 3, 2, 1]),
      cell('sysrec11', 'recordings', [2, 3, 1, 1]),
      cell('syssto11', 'storage', [3, 3, 1, 1]),
    ],
  ],
  [
    'sysrecordings',
    'Recordings',
    [
      cell('sysrec42', 'recordings', [0, 0, 4, 2]),
      cell('syssto42', 'storage', [0, 2, 4, 2]),
      cell('sysrec22', 'recordings', [0, 4, 2, 2]),
      cell('syssto22', 'storage', [2, 4, 2, 2]),
    ],
  ],
]

const drawn = ([id, view]: Cell): DashboardWidget => widget(id, 'system', [], { view })

const SECTIONS: readonly DashboardSection[] = GROUPS.map(([id, title, cells]) => ({
  id,
  title,
  widgets: cells.map(drawn),
}))

export const DEMO_SYSTEM: DashboardContent = {
  title: 'Home',
  icon: 'house',
  pages: [
    {
      id: 'syshome1',
      title: 'System',
      icon: 'house',
      sections: [...SECTIONS],
      layouts: {
        desktop: {
          sections: GROUPS.map(([id, , cells], i) =>
            pos(id, i * 4, 0, 4, ...cells.map(([, , place]) => place)),
          ),
        },
        phone: {
          sections: GROUPS.map(([id, , cells], i) =>
            pos(id, 0, i, 4, ...cells.map(([, , place]) => place)),
          ),
        },
      },
    },
  ],
}
