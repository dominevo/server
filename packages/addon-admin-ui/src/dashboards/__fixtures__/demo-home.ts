/** The dashboards of the screenshots: a home with three pages, and two of other people. */

import type { DeviceTile } from '@dominevo/types'
import type {
  DashboardContent,
  DashboardPage,
  DashboardSection,
  DashboardWidget,
} from '@dominevo/types/client'
import { DEMO_AUTO_PAGE, DEMO_AUTO_TILES } from './demo-auto'
import { at, pos, widget } from './documents'
import * as tiles from './tiles'

const LIVING: DashboardSection = {
  id: 'living01',
  title: 'Living room',
  icon: 'sofa',
  widgets: [
    widget('tilelamp', 'device-tile', [111]),
    widget('tilecurt', 'device-tile', [112]),
    widget('tileclim', 'device-tile', [113]),
    widget('tiletv01', 'media-player', [114]),
    widget('charttmp', 'sensor-chart', [115], { title: 'Temperature' }),
  ],
}
const HALL: DashboardSection = {
  id: 'hall0001',
  title: 'Hall',
  icon: 'door-open',
  widgets: [widget('camentry', 'camera', [101]), widget('tilelock', 'device-tile', [116])],
}
const KITCHEN: DashboardSection = {
  id: 'kitchen1',
  title: 'Kitchen',
  icon: 'utensils',
  widgets: [
    widget('tilekitc', 'device-tile', [117]),
    widget('tileoven', 'device-tile', [118]),
    widget('tiletv02', 'media-player', [123]),
  ],
}
const SCENES: DashboardSection = {
  id: 'scenes01',
  title: 'Scenes',
  icon: 'play',
  widgets: [widget('scenengt', 'scene-button', [119]), widget('sceneout', 'scene-button', [120])],
}

const NEWER: DashboardWidget = widget('newer001', 'floor-plan', [])

const fromAddon = (id: string, widgetId: string, devices: number[]): DashboardWidget => ({
  ...widget(id, widgetId, devices),
  source: 'addon',
})

/** Its addon does not have the clock. */
const FROM_ADDONS: readonly DashboardWidget[] = [
  fromAddon('addon001', 'demo/clock', []),
  fromAddon('addonnew', 'demo/radar', []),
  fromAddon('addonbad', 'demo/notes', []),
  fromAddon('addonset', 'demo/weather', [101]),
  // Of a device this person may not see.
  fromAddon('addongon', 'demo/weather', [199]),
]

/** One of each thing that has no state to draw. */
const TROUBLE: DashboardSection = {
  id: 'trouble1',
  title: 'Not as usual',
  widgets: [
    widget('unknlock', 'device-tile', [121]),
    widget('offlnfan', 'device-tile', [122]),
    widget('gonedevi', 'device-tile', [199]),
    widget('gonecame', 'camera', [198]),
    NEWER,
    ...FROM_ADDONS,
  ],
}

const TROUBLE_LAYOUTS: DashboardPage['layouts'] = {
  tablet: {
    sections: [
      pos(
        'trouble1',
        0,
        0,
        8,
        at('unknlock', 0, 0, 2, 1),
        at('offlnfan', 2, 0, 2, 1),
        at('gonedevi', 4, 0, 2, 1),
        at('gonecame', 6, 0, 2, 1),
        at('newer001', 0, 1, 2, 1),
        at('addon001', 2, 1, 2, 1),
        at('addonnew', 4, 1, 2, 1),
        at('addonbad', 6, 1, 2, 1),
        at('addonset', 0, 2, 4, 2),
        at('addongon', 4, 2, 4, 1),
      ),
    ],
  },
}
const EMPTY: DashboardPage['layouts'] = { desktop: { sections: [] } }

export const DEMO_HOME: DashboardContent = {
  title: 'Home',
  icon: 'house',
  pages: [
    {
      id: 'groundfl',
      title: 'Ground floor',
      icon: 'house',
      sections: [LIVING, HALL, KITCHEN, SCENES],
      layouts: {
        tablet: {
          sections: [
            pos(
              'living01',
              0,
              0,
              4,
              at('tilelamp', 0, 0, 2, 1),
              at('tilecurt', 2, 0, 2, 1),
              at('tileclim', 0, 1, 2, 1),
              at('tiletv01', 2, 1, 2, 1),
              at('charttmp', 0, 2, 4, 1),
            ),
            pos('hall0001', 4, 0, 4, at('camentry', 0, 0, 4, 2), at('tilelock', 0, 2, 4, 1)),
            pos(
              'kitchen1',
              0,
              1,
              4,
              at('tilekitc', 0, 0, 2, 1),
              at('tileoven', 2, 0, 2, 1),
              at('tiletv02', 0, 1, 4, 1),
            ),
            pos('scenes01', 4, 1, 4, at('scenengt', 0, 0, 2, 1), at('sceneout', 2, 0, 2, 1)),
          ],
        },
      },
    },
    {
      id: 'bedrooms',
      title: 'Bedrooms',
      icon: 'bed',
      sections: [TROUBLE],
      layouts: TROUBLE_LAYOUTS,
    },
    { id: 'energy01', title: 'Energy', icon: 'zap', sections: [], layouts: EMPTY },
  ],
}

/** With the page of what the hub works out, which only an admin can make. */
export const DEMO_ADMIN_HOME: DashboardContent = {
  ...DEMO_HOME,
  pages: [...DEMO_HOME.pages, DEMO_AUTO_PAGE],
}

const other = (title: string, icon: string, id: string): DashboardContent => ({
  title,
  icon,
  pages: [{ id, title: 'Home', sections: [], layouts: EMPTY }],
})
export const DEMO_TABLET = other('Hall tablet', 'tablet', 'tabletpg')
export const DEMO_USAGE = other('Consumption', 'zap', 'usagepag')

const curtain = tiles.tile(112, {
  kind: 'cover',
  role: 'curtain',
  state: 'open',
  tone: 'primary',
  lit: true,
  icon: 'blinds',
  name: 'Curtain',
  stateText: tiles.text('Open'),
  primary: tiles.action('close', 'Close'),
  rowActions: [
    {
      id: 'open',
      keep: true,
      parts: [
        tiles.button('open', 'Open'),
        tiles.button('stop', 'Stop'),
        tiles.button('close', 'Close'),
      ],
    },
  ],
})

const climate = tiles.tile(113, {
  kind: 'climate',
  role: 'climate',
  state: 'heating',
  tone: 'heat',
  lit: true,
  icon: 'thermometer',
  name: 'Climate',
  stateText: tiles.text('Heating'),
  value: tiles.text('20.9°'),
  rowActions: [
    { id: 'power', parts: [tiles.button('turnOff', 'Turn off')] },
    {
      id: 'setpoint',
      parts: [tiles.stepper('setSetpoint', 21, '°C', 0.5, { min: 5, max: 30 })],
    },
  ],
})

const oven = tiles.tile(118, {
  state: 'on',
  tone: 'primary',
  lit: true,
  name: 'Oven',
  stateText: tiles.text('On'),
  value: tiles.text('1.2 kW'),
  primary: tiles.action('turnOff', 'Turn off'),
  rowActions: [{ id: 'turnOn', parts: [tiles.button('turnOff', 'Turn off')] }],
})

export const DEMO_TILES: ReadonlyMap<number, DeviceTile> = new Map(
  [
    tiles.camera(101),
    tiles.lampOn(111),
    curtain,
    climate,
    tiles.playerPlaying(114),
    tiles.reading(115, 'temperature', 'Temperature', '20.9°'),
    tiles.lockLocked(116),
    tiles.lampOff(117, 'Kitchen light'),
    oven,
    tiles.scene(119),
    tiles.scene(120, 'Leaving', 'door-closed'),
    tiles.lockUnknown(121),
    tiles.offline(122),
    tiles.playerOff(123, 'Kitchen TV'),
    ...DEMO_AUTO_TILES,
  ].map((one): readonly [number, DeviceTile] => [one.authority, one]),
)
