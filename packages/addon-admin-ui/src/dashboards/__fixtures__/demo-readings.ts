/** The large readings and their states, for the screenshots (`?dashboards=readings`). */
import type { BatteryStatus, DeviceTile, EnergySystemStatus } from '@dominevo/types'
import type { DashboardContent } from '@dominevo/types/client'
import { BATTERY_STATUS } from './controls'
import { at, pos, widget } from './documents'
import { ENERGY_STATUS, HEAT_PUMP_LINK, HEAT_PUMP_STATUS } from './readings'
import { offline, reading, text, tile } from './tiles'

const device = (deviceId: number, name: string): DeviceTile =>
  tile(deviceId, { kind: 'sensor-binary', role: 'contact', icon: 'door-closed', name })
const system = (deviceId: number, name: string): DeviceTile =>
  tile(deviceId, {
    kind: 'sensor-measurement',
    role: 'power',
    state: 'normal',
    tone: 'success',
    lit: true,
    icon: 'zap',
    name,
    stateText: text('4.2 kW'),
  })

export const READING_TILES: readonly DeviceTile[] = [
  reading(170, 'temperature', 'Living room temperature', '21.4°'),
  reading(171, 'humidity', 'Bathroom', '58%'),
  device(172, 'Door sensor'),
  system(173, 'Energy'),
  device(174, 'Garden camera'),
  device(175, 'Remote'),
  device(176, 'Window sensor'),
  system(177, 'Holiday house'),
  {
    ...reading(178, 'temperature', 'Cellar', '—'),
    state: 'unknown',
  },
  reading(179, 'humidity', 'Greenhouse', '61%'),
  offline(180, 'Shed'),
  { ...device(181, 'Front door'), state: 'closed', stateText: text('Closed') },
  { ...device(182, 'Cellar door'), state: 'closed', stateText: text('Closed') },
  device(183, 'Path light'),
]

const battery = (over: Partial<BatteryStatus>): object => ({ ...BATTERY_STATUS, ...over })
/** Its own heat pump is not the one shown: the system is linked to another device. */
const FULL_SYSTEM: EnergySystemStatus = {
  ...ENERGY_STATUS,
  grid: ENERGY_STATUS.grid && { ...ENERGY_STATUS.grid, powerW: null },
  heatPump: { powerW: 900, energyKwh: null, todayKwh: 3 },
}

/** What only the state of the capability says, by device. */
export const READING_STATUS: ReadonlyMap<number, object> = new Map<number, object>([
  [172, battery({})],
  [173, ENERGY_STATUS],
  [174, battery({ level: 64, charging: 'solar', chargeState: 'charging' })],
  [175, battery({ level: 15, binary: true })],
  [176, battery({ level: null, charging: 'unknown' })],
  [177, FULL_SYSTEM],
  [183, battery({ level: 64, charging: 'solar' })],
  [HEAT_PUMP_LINK.source.deviceId ?? 0, HEAT_PUMP_STATUS],
])

const chart = (deviceId: number, config = {}) =>
  widget(`chart${deviceId}`, 'sensor-chart', [deviceId], config)
const charge = (deviceId: number) => widget(`charg${deviceId}`, 'battery', [deviceId])
const energy = (deviceId: number) => widget(`power${deviceId}`, 'energy', [deviceId])
const weather = (id: string, config = {}) => widget(`sky0${id}`, 'weather', [], config)

const READINGS = [
  at('chart170', 0, 0, 4, 2),
  at('chart171', 0, 2, 2, 2),
  at('charg172', 2, 2, 2, 2),
  at('power173', 0, 4, 4, 2),
  at('sky0home', 0, 6, 4, 2),
]
const STATES = [
  at('charg174', 0, 0, 2, 2),
  at('charg175', 2, 0, 2, 2),
  at('charg176', 0, 2, 2, 2),
  at('chart178', 2, 2, 2, 2),
  at('power177', 0, 4, 4, 2),
  at('chart179', 0, 6, 4, 2),
  at('sky0lake', 0, 8, 4, 2),
]
const MORE = [
  at('sky0othr', 0, 0, 4, 2),
  at('sky0gone', 0, 2, 4, 2),
  at('charg180', 0, 4, 2, 2),
  at('chart180', 2, 4, 2, 2),
  at('chart181', 0, 6, 4, 2),
  at('chart182', 0, 8, 2, 2),
  at('charg183', 2, 8, 2, 2),
  at('sky0past', 0, 10, 4, 2),
]

export const DEMO_READINGS: DashboardContent = {
  title: 'Home',
  icon: 'house',
  pages: [
    {
      id: 'readings',
      title: 'Readings',
      icon: 'house',
      sections: [
        {
          id: 'largerea',
          title: 'Large readings',
          widgets: [chart(170), chart(171), charge(172), energy(173), weather('home')],
        },
        {
          id: 'statesre',
          title: 'Other states',
          widgets: [
            charge(174),
            charge(175),
            charge(176),
            chart(178),
            energy(177),
            chart(179),
            weather('lake', { placeId: 'p-lake' }),
          ],
        },
        {
          id: 'missingr',
          title: 'Nothing to show',
          widgets: [
            weather('othr', { placeId: 'p-other' }),
            weather('gone', { placeId: 'p-gone' }),
            charge(180),
            chart(180),
            chart(181),
            chart(182),
            charge(183),
            weather('past', { placeId: 'p-own' }),
          ],
        },
      ],
      layouts: {
        phone: {
          sections: [
            pos('largerea', 0, 0, 4, ...READINGS),
            pos('statesre', 0, 9, 4, ...STATES),
            pos('missingr', 0, 20, 4, ...MORE),
          ],
        },
        desktop: {
          sections: [
            pos('largerea', 0, 0, 4, ...READINGS),
            pos('statesre', 4, 0, 4, ...STATES),
            pos('missingr', 8, 0, 4, ...MORE),
          ],
        },
      },
    },
  ],
}
