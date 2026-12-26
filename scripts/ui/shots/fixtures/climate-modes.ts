/**
 * The colour of a climate device is its mode (planning#1639, D1275): tiles in heat that waits (113),
 * that heats (117), that dries (111), in cool that waits (141) and off (123). Load it BEFORE
 * `dashboards`, which answers the rest. The scenes are on `/climate-scenes-preview`.
 */
import type { DeviceTile } from '@dominevo/types'
import { DEMO_TILES } from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/demo-home'
import * as tiles from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/tiles'
import { defineFixtures } from './_define'

const climate = (deviceId: number, name: string, over: Partial<DeviceTile>): DeviceTile =>
  tiles.tile(deviceId, {
    kind: 'climate',
    role: 'climate',
    glyph: 'climate.climate',
    icon: 'thermometer',
    name,
    value: tiles.text('20.9°'),
    primary: tiles.action('turnOff', 'Turn off'),
    rowActions: [
      { id: 'power', parts: [tiles.button('turnOff', 'Turn off')] },
      {
        id: 'setpoint',
        parts: [tiles.stepper('setSetpoint', 21, '°C', 0.5, { min: 5, max: 30 })],
      },
    ],
    ...over,
  })

const TILES: ReadonlyMap<number, DeviceTile> = new Map(
  [
    climate(113, 'Waits', {
      state: 'idle',
      tone: 'heat',
      lit: false,
      stateText: tiles.text('Heating'),
    }),
    climate(117, 'Heats', {
      state: 'heat',
      tone: 'heat',
      lit: true,
      stateText: tiles.text('Heating'),
    }),
    climate(111, 'Dries', {
      state: 'idle',
      tone: 'info',
      lit: true,
      stateText: tiles.text('Drying'),
    }),
    climate(141, 'Cool, waits', {
      state: 'idle',
      tone: 'info',
      lit: false,
      stateText: tiles.text('Cooling'),
    }),
    climate(123, 'Is off', {
      state: 'off',
      primary: tiles.action('turnOn', 'Turn on'),
      stateText: tiles.text('Off'),
    }),
  ].map((tile) => [tile.authority, tile]),
)

export default defineFixtures({
  area: 'climate-modes',
  description: 'Climate tiles by mode: waiting, heating, drying, off',
  handlers: {
    'deviceTiles.getTiles': ({ deviceIds }: { readonly deviceIds: readonly number[] }) => ({
      unchanged: false,
      revision: 'r1',
      tiles: deviceIds.map((id) => TILES.get(id) ?? DEMO_TILES.get(id) ?? null),
    }),
  },
})
