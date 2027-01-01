/**
 * What a page has beside its sections, for the screenshots (`?dashboards=extras`): quick chips, a
 * background on each page, second values, and a player in the remote style at every size.
 */
import type { DeviceTile } from '@dominevo/types'
import {
  DASHBOARD_BACKGROUNDS,
  type DashboardChip,
  type DashboardContent,
  type DashboardPage,
  type DashboardWidget,
} from '@dominevo/types/client'
import { at, pos, widget } from './documents'
import { lampOff, lockLocked, playerPlaying, reading, text, tile } from './tiles'

export const EXTRAS_PLAYER = 261

export const EXTRAS_TILES: readonly DeviceTile[] = [
  lampOff(251, 'Sofa lamp'),
  lockLocked(252, 'Front door'),
  tile(253, {
    name: 'Kitchen window',
    kind: 'sensor-binary',
    role: 'contact',
    state: 'open',
    tone: 'warning',
    lit: true,
    stateText: text('Open'),
    icon: 'door-open',
  }),
  tile(254, {
    name: 'Heater plug',
    state: 'on',
    tone: 'primary',
    lit: true,
    stateText: text('On'),
  }),
  reading(255, 'power', 'Heater power', '84 W'),
  reading(256, 'temperature', 'Bedroom', '19.5°'),
  tile(257, {
    name: 'Smoke alarm',
    kind: 'sensor-binary',
    role: 'smoke',
    state: 'detected',
    tone: 'danger',
    lit: true,
    stateText: text('Smoke'),
    icon: 'flame',
  }),
  reading(258, 'humidity', 'Bedroom humidity', '48%'),
  { ...playerPlaying(EXTRAS_PLAYER, 'Living room TV'), remote: true },
]

/** The charge of the devices a chip shows it of. */
export const EXTRAS_BATTERIES: ReadonlyMap<number, number> = new Map([
  [252, 18],
  [253, 76],
])

const chip = (n: number, deviceId: number, over: object = {}): DashboardChip => ({
  id: `extrachip${String(n).padStart(2, '0')}`,
  source: 'device',
  devices: [deviceId],
  ...over,
})

const CHIPS: readonly DashboardChip[] = [
  chip(1, 251, { tap: 'action' }),
  chip(2, 252, { tap: 'action' }),
  chip(3, 253),
  chip(4, 257),
  chip(5, 252, { show: 'battery' }),
  chip(6, 256, { name: 'hidden' }),
  chip(7, 254, { tap: 'action' }),
  chip(8, 253, { show: 'battery' }),
  { id: 'extrachip09', source: 'people', devices: [231, 232, 233] },
]

const second = (id: string, deviceId: number, of: number): DashboardWidget => ({
  ...widget(id, 'device-tile', [deviceId]),
  second: { device: of },
})
const remote = (id: string): DashboardWidget => ({
  ...widget(id, 'device-tile', [EXTRAS_PLAYER]),
  look: { style: 'remote' },
})

const VALUES = [
  second('extrasec1', 254, 255),
  second('extrasec2', 256, 258),
  widget('extraone3', 'device-tile', [251]),
  widget('extraone4', 'device-tile', [252]),
]
const REMOTES = ['extrarem1', 'extrarem2', 'extrarem3', 'extrarem4', 'extrarem5'].map(remote)

const HOME: DashboardPage = {
  id: 'extrahome',
  title: 'Home',
  icon: 'house',
  background: 'dusk',
  chips: [...CHIPS],
  sections: [
    { id: 'extravals', title: 'Second values', widgets: VALUES },
    { id: 'extrarems', title: 'Remote', widgets: REMOTES },
  ],
  layouts: {
    desktop: {
      sections: [
        pos(
          'extravals',
          0,
          0,
          4,
          at('extrasec1', 0, 0, 1, 1),
          at('extrasec2', 1, 0, 1, 1),
          at('extraone3', 2, 0, 1, 1),
          at('extraone4', 3, 0, 1, 1),
        ),
        pos(
          'extrarems',
          4,
          0,
          8,
          at('extrarem1', 0, 0, 1, 1),
          at('extrarem2', 1, 0, 2, 1),
          at('extrarem3', 3, 0, 4, 1),
          at('extrarem4', 0, 1, 2, 2),
          at('extrarem5', 2, 1, 4, 2),
        ),
      ],
    },
    phone: {
      sections: [
        pos(
          'extravals',
          0,
          0,
          4,
          at('extrasec1', 0, 0, 1, 1),
          at('extrasec2', 1, 0, 1, 1),
          at('extraone3', 2, 0, 1, 1),
          at('extraone4', 3, 0, 1, 1),
        ),
        pos(
          'extrarems',
          0,
          1,
          4,
          at('extrarem1', 0, 0, 1, 1),
          at('extrarem2', 1, 0, 2, 1),
          at('extrarem3', 0, 1, 4, 1),
          at('extrarem5', 0, 2, 4, 2),
          at('extrarem4', 0, 4, 2, 2),
        ),
      ],
    },
  },
}

/** One page for each of the other backgrounds, with a tile to see it behind. */
const tinted = DASHBOARD_BACKGROUNDS.filter((preset) => preset !== HOME.background).map(
  (preset, n): DashboardPage => {
    const id = `extratint${n}`
    const shown = widget(`${id}w`, 'device-tile', [254])
    return {
      id,
      title: preset.charAt(0).toUpperCase() + preset.slice(1),
      background: preset,
      chips: CHIPS.slice(0, 3).map((one) => ({ ...one, id: `${id}c${one.id.slice(-2)}` })),
      sections: [{ id: `${id}s`, title: 'Plugs', widgets: [shown] }],
      layouts: { desktop: { sections: [pos(`${id}s`, 0, 0, 4, at(shown.id, 0, 0, 2, 1))] } },
    }
  },
)

export const DEMO_EXTRAS: DashboardContent = {
  title: 'Home',
  icon: 'house',
  pages: [HOME, ...tinted],
}
