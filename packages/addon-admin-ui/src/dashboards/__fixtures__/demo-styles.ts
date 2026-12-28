/** Every style a device is drawn in, at every size of it, for the screenshots (`?dashboards=styles`). */
import type { DeviceDetail, DeviceTile } from '@dominevo/types'
import type { DashboardContent, DashboardWidget, GridItem } from '@dominevo/types/client'
import { type GridSize, placeNew } from '../model/layout'
import { type DrawnStyle, scaleOf, type StyleSubject, stylesOf } from '../model/style-sizes'
import {
  ALARM_STATUS,
  alarmHome,
  alarmVacation,
  blind,
  colourDetail,
  dimmerOff,
  dimmerOn,
  fanDetail,
  fanOn,
  PLAYER_STATUS,
  thermostat,
  vacuum,
  VACATION_STATUS,
} from './controls'
import { pos, widget } from './documents'
import { lampOn, lockLocked, lockUnknown, offline, playerPlaying, reading, scene } from './tiles'

export const STYLE_TILES: readonly DeviceTile[] = [
  dimmerOn(240),
  blind(241),
  fanOn(242),
  thermostat(243, 'heating', 'Living room'),
  lockLocked(244),
  vacuum(245, 'Robot'),
  scene(246),
  alarmHome(247),
  alarmVacation(248),
  playerPlaying(249, 'Kitchen speaker'),
  reading(250, 'temperature', 'Bathroom', '21.4°'),
  lampOn(251, 'Desk lamp'),
  offline(252),
  dimmerOff(253, 'Night lamp'),
  lockUnknown(254, 'Back door'),
]

export const STYLE_DETAILS: readonly DeviceDetail[] = [colourDetail(240), fanDetail(242)]

export const STYLE_STATUS: ReadonlyMap<number, object> = new Map<number, object>([
  [247, ALARM_STATUS],
  [248, VACATION_STATUS],
  [249, PLAYER_STATUS],
])

interface Family {
  readonly title: string
  readonly deviceId: number
  readonly subject: StyleSubject
  readonly modes?: number
}

const FAMILIES: readonly Family[] = [
  { title: 'Light', deviceId: 240, subject: 'light' },
  { title: 'Cover', deviceId: 241, subject: 'cover' },
  { title: 'Fan', deviceId: 242, subject: 'fan' },
  { title: 'Climate', deviceId: 243, subject: 'climate' },
  { title: 'Lock', deviceId: 244, subject: 'lock' },
  { title: 'Buttons', deviceId: 245, subject: 'buttons' },
  { title: 'Scene', deviceId: 246, subject: 'scene' },
  { title: 'Alarm', deviceId: 247, subject: 'alarm', modes: 4 },
  { title: 'Alarm with six modes', deviceId: 248, subject: 'alarm', modes: 6 },
  { title: 'Player', deviceId: 249, subject: 'player' },
  { title: 'Reading', deviceId: 250, subject: 'other' },
]

/** Away, off, not known: the states a style is also drawn in. */
const OTHERS: readonly (readonly [number, DrawnStyle, GridSize])[] = [
  [252, 'control', { w: 1, h: 1 }],
  [252, 'control', { w: 2, h: 1 }],
  [253, 'control', { w: 1, h: 1 }],
  [252, 'control', { w: 2, h: 2 }],
  [253, 'control', { w: 2, h: 2 }],
  [253, 'control', { w: 2, h: 1 }],
  [254, 'control', { w: 2, h: 1 }],
  [251, 'control', { w: 2, h: 1 }],
  [251, 'control', { w: 2, h: 2 }],
  [254, 'simple', { w: 1, h: 1 }],
]

interface Placed {
  readonly widget: DashboardWidget
  readonly item: GridItem
}

const COLUMNS = 4

const styledWidget = (id: string, deviceId: number, style: DrawnStyle): DashboardWidget => ({
  ...widget(id, 'device-tile', [deviceId]),
  look: { style },
})

function packed(
  prefix: string,
  wanted: readonly (readonly [number, DrawnStyle, GridSize])[],
): readonly Placed[] {
  return wanted.reduce<readonly Placed[]>((placed, [deviceId, style, size], at) => {
    const id = `${prefix}${String(at).padStart(4, '0')}`
    const rect = placeNew(
      placed.map(({ item }) => item),
      size,
      COLUMNS,
    )
    return [...placed, { widget: styledWidget(id, deviceId, style), item: { id, ...rect } }]
  }, [])
}

const SECTIONS = [
  ...FAMILIES.map(({ title, deviceId, subject, modes }, at) => ({
    id: `styles${String(at).padStart(2, '0')}`,
    title,
    placed: packed(
      `st${String(at).padStart(2, '0')}`,
      stylesOf(subject).flatMap((style) =>
        (scaleOf(subject, style, modes ?? null)?.sizes ?? []).map(
          (size) => [deviceId, style, size] as const,
        ),
      ),
    ),
  })),
  { id: 'styles99', title: 'Other states', placed: packed('st99', OTHERS) },
]

const rowsOf = (placed: readonly Placed[]): number =>
  Math.max(...placed.map(({ item }) => item.y + item.h))

/** The sections one under the other, in as many columns of four as the page has. */
function sectionsIn(across: number) {
  const bottoms = Array.from({ length: across }, () => 0)
  return SECTIONS.map(({ id, placed }) => {
    const column = bottoms.indexOf(Math.min(...bottoms))
    const y = bottoms[column] ?? 0
    bottoms[column] = y + rowsOf(placed)
    return pos(id, column * COLUMNS, y, COLUMNS, ...placed.map(({ item }) => item))
  })
}

export const DEMO_STYLES: DashboardContent = {
  title: 'Home',
  icon: 'house',
  pages: [
    {
      id: 'stylepag',
      title: 'Styles',
      icon: 'house',
      sections: SECTIONS.map(({ id, title, placed }) => ({
        id,
        title,
        widgets: placed.map((one) => one.widget),
      })),
      layouts: { phone: { sections: sectionsIn(1) }, desktop: { sections: sectionsIn(3) } },
    },
  ],
}
