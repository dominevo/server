import { DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  findDuplicateGatewaySensors,
  findStationReadingChildren,
  restoredGatewayKeys,
  type DuplicateScanRow,
} from '../ecowitt-duplicate-sensors.js'
import type { Sensor } from '@apocaliss92/nodewitt'
import { childEntriesForGroup, entriesForGroup } from '../ecowitt-sensor-groups.js'

const GW = 'ecowitt:192-168-20-181'
const container = (
  id: number,
  deviceGroup: string,
  type: DeviceType = deviceGroup === 'weather-station'
    ? DeviceType.WeatherStation
    : DeviceType.Container,
): DuplicateScanRow => ({
  id,
  type,
  parentDeviceId: null,
  // As the hub stores it: a Container carries its gateway and group, never `system`.
  config: { gatewayId: GW, deviceGroup },
})
const sensor = (id: number, parent: number, sensorId: string, mark = ''): DuplicateScanRow => ({
  id,
  type: DeviceType.Sensor,
  parentDeviceId: parent,
  config: { sensorId, gatewayId: GW, mark },
})

describe('duplicate sensors under the gateway container', () => {
  const rows: DuplicateScanRow[] = [
    container(290, 'gateway'),
    sensor(291, 290, 'gateway:tempinf', 'own'),
    sensor(292, 290, 'gateway:humidityin', 'own'),
    sensor(293, 290, 'gateway:baromabsin', 'own'),
    sensor(294, 290, 'gateway:baromrelin', 'own'),
    sensor(4967, 290, 'gateway:temp1f'),
    sensor(5043, 290, 'gateway:0x02'),
    container(295, 'weather-station'),
    sensor(3900, 295, '8E:0x02', 'live'),
    container(315, 'temp-sensor-ch1'),
    sensor(4177, 315, '8E:temp1f', 'live'),
  ]

  it('returns only the copies of a sensor another container owns', () => {
    const { duplicates, scanned } = findDuplicateGatewaySensors(rows)
    expect([...duplicates].sort()).toEqual([4967, 5043])
    expect(scanned).toBe(8)
  })

  it('never returns the gateway own sensors nor the group children', () => {
    const { duplicates } = findDuplicateGatewaySensors(rows)
    for (const keep of [291, 292, 293, 294, 3900, 4177]) expect(duplicates).not.toContain(keep)
  })

  it('a gateway of another integration with the same key is not a duplicate', () => {
    const other: DuplicateScanRow = {
      ...container(400, 'weather-station'),
      config: {
        system: 'ecowitt',
        gatewayId: 'ecowitt:10-0-0-9',
        deviceGroup: 'weather-station',
      },
    }
    const twin = {
      ...sensor(401, 400, 'gateway:tempinf'),
      config: { sensorId: 'gateway:tempinf' },
    }
    expect(findDuplicateGatewaySensors([...rows, other, twin]).duplicates).not.toContain(291)
  })

  it('is idempotent: nothing left to remove once the duplicates are gone', () => {
    const left = rows.filter((r) => r.id !== 4967 && r.id !== 5043)
    expect(findDuplicateGatewaySensors(left).duplicates).toEqual([])
  })
})

describe('the container spawns only sensors of its own group', () => {
  const entries = [
    { sensorId: 'gateway:tempinf', quantity: 'temperature' },
    { sensorId: 'gateway:0x02', quantity: 'temperature' },
    { sensorId: 'gateway:unseen', quantity: 'temperature' },
  ] as const
  const liveSensor = (id: string, category: Sensor['category']): Sensor => ({
    id,
    quantity: 'temperature',
    value: 1,
    unit: '',
    raw: '1',
    lastUpdated: 0,
    category,
  })
  // The live ids are the settled ones: the weather station is `8E:0x02`, not `gateway:0x02`.
  const live = [liveSensor('gateway:tempinf', 'gateway'), liveSensor('8E:0x02', 'weather-station')]

  it('the gateway container drops the reading now owned by a weather station, keeps the rest', () => {
    const ids = entriesForGroup(entries, 'gateway', live).map((e) => e.sensorId)
    expect(ids).toEqual(['gateway:tempinf', 'gateway:unseen'])
  })

  it('the weather-station container keeps it', () => {
    const ids = entriesForGroup(entries, 'weather-station', live).map((e) => e.sensorId)
    expect(ids).toEqual(['gateway:0x02', 'gateway:unseen'])
  })
})

/** The station carries every reading. */
const all = (): boolean => true

describe('sensor children whose reading the station now supplies', () => {
  const rows: DuplicateScanRow[] = [
    container(290, 'gateway'),
    sensor(291, 290, 'gateway:tempinf', 'own'),
    sensor(293, 290, 'gateway:baromabsin', 'own'),
    container(295, 'weather-station'),
    sensor(3900, 295, '8E:0x02'),
    sensor(3903, 295, '8E:5'),
    sensor(3907, 295, '8E:0x19'),
    sensor(3918, 295, '8E:0x13'),
    sensor(3950, 295, '8E:wh68batt'),
    container(315, 'temp-sensor-ch1'),
    sensor(4177, 315, '8E:temp1f'),
  ]

  it('tombstones the station readings once and keeps every other child', () => {
    expect([...findStationReadingChildren(rows, all).retired].sort()).toEqual([
      3900, 3903, 3907, 3918,
    ])
  })

  it('is idempotent: nothing is left once they are gone', () => {
    const left = rows.filter((r) => ![3900, 3903, 3907, 3918].includes(r.id))
    expect(findStationReadingChildren(left, all).retired).toEqual([])
  })

  it('never touches the gateway indoor readings nor a channel sensor', () => {
    const ids = findStationReadingChildren(rows, all).retired
    for (const keep of [291, 293, 4177, 3950]) expect(ids).not.toContain(keep)
  })
})

describe('the weather-station container children', () => {
  const entries = [
    { sensorId: '8E:0x02', quantity: 'temperature' },
    { sensorId: '8E:0x13', quantity: 'precipitation' },
    { sensorId: '8E:wh68batt', quantity: 'battery' },
    { sensorId: '8E:lightning_num', quantity: 'lightning_count' },
  ] as const
  const liveIn = (category: Sensor['category']): Sensor[] =>
    entries.map((e) => ({
      id: e.sensorId,
      quantity: 'temperature',
      value: 1,
      unit: '',
      raw: '1',
      lastUpdated: 0,
      category,
    }))

  it('skips the readings the station supplies, keeps battery and lightning', () => {
    const ids = childEntriesForGroup(entries, 'weather-station', liveIn('weather-station')).map(
      (e) => e.sensorId,
    )
    expect(ids).toEqual(['8E:wh68batt', '8E:lightning_num'])
  })

  it('another group keeps every entry', () => {
    expect(childEntriesForGroup(entries, 'gateway', liveIn('gateway'))).toHaveLength(4)
  })
})

describe('the gateways a restore brings back', () => {
  it('lists each gateway once, and ignores a row without one', () => {
    expect(
      restoredGatewayKeys([
        { config: { gatewayId: GW } },
        { config: { gatewayId: GW, deviceGroup: 'weather-station' } },
        { config: { gatewayId: 'ecowitt:10-0-0-2' } },
        { config: {} },
      ]),
    ).toEqual([GW, 'ecowitt:10-0-0-2'])
  })
})

describe('the light-sensor child the station replaces', () => {
  const rows = [
    container(295, 'weather-station'),
    {
      id: 4000,
      type: DeviceType.Sensor,
      parentDeviceId: 295,
      config: { sensorId: '8E:0x15', gatewayId: GW, quantity: 'illuminance' },
    },
  ] satisfies DuplicateScanRow[]

  it('is retired once the station carries the reading', () => {
    expect(findStationReadingChildren(rows, all)).toEqual({ retired: [4000], waiting: [] })
  })

  it('waits, and is not removed, while the station carries nothing', () => {
    expect(findStationReadingChildren(rows, () => false)).toEqual({
      retired: [],
      waiting: ['8E:0x15'],
    })
  })
})

describe('station readings minted under the gateway container', () => {
  const gw = (id: number, parent: number, sensorId: string): DuplicateScanRow =>
    sensor(id, parent, sensorId)

  it('retires gateway:0x0B when the same gateway has a weather station', () => {
    const rows = [
      container(290, 'gateway'),
      gw(5100, 290, 'gateway:0x0B'),
      gw(5101, 290, 'gateway:0x0E'),
      container(295, 'weather-station'),
    ]
    expect([...findStationReadingChildren(rows, all).retired].sort()).toEqual([5100, 5101])
  })

  it('keeps it when the gateway has no weather station', () => {
    const rows = [container(290, 'gateway'), gw(5100, 290, 'gateway:0x0B')]
    expect(findStationReadingChildren(rows, all)).toEqual({ retired: [], waiting: [] })
  })

  it('keeps it when only ANOTHER gateway has a station', () => {
    const other: DuplicateScanRow = {
      id: 400,
      type: DeviceType.WeatherStation,
      parentDeviceId: null,
      config: { gatewayId: 'ecowitt:10-0-0-2', deviceGroup: 'weather-station' },
    }
    const rows = [container(290, 'gateway'), gw(5100, 290, 'gateway:0x0B'), other]
    expect(findStationReadingChildren(rows, all)).toEqual({ retired: [], waiting: [] })
  })

  it('keeps a non station-reading sensor under the gateway', () => {
    const rows = [
      container(290, 'gateway'),
      gw(5102, 290, 'gateway:wh68batt'),
      sensor(5103, 290, 'gateway:tempinf'),
      container(295, 'weather-station'),
    ]
    expect(findStationReadingChildren(rows, all)).toEqual({ retired: [], waiting: [] })
  })
})

describe('the gateway container does not spawn station readings when a station exists', () => {
  const live = (category: Sensor['category'], id: string): Sensor => ({
    id,
    quantity: 'temperature',
    value: 1,
    unit: '',
    raw: '1',
    lastUpdated: 0,
    category,
  })
  const entries = [
    { sensorId: 'gateway:0x0B', quantity: 'speed' },
    { sensorId: 'gateway:wh68batt', quantity: 'battery' },
  ] as const

  it('drops the station reading, keeps the rest, when the live set has a station', () => {
    const ids = childEntriesForGroup(entries, 'gateway', [live('weather-station', '8E:0x02')]).map(
      (e) => e.sensorId,
    )
    expect(ids).toEqual(['gateway:wh68batt'])
  })

  it('keeps the reading when the live set has no station', () => {
    const ids = childEntriesForGroup(entries, 'gateway', [live('gateway', 'gateway:tempinf')]).map(
      (e) => e.sensorId,
    )
    expect(ids).toEqual(['gateway:0x0B', 'gateway:wh68batt'])
  })
  it('keeps a black globe, and a rain gauge of its own when the station has no rain', () => {
    const own = [
      { sensorId: 'C1:0x0E', quantity: 'precipitation_rate' },
      { sensorId: 'C1:0x14', quantity: 'precipitation' },
      { sensorId: 'B2:0xA1', quantity: 'temperature' },
    ] as const
    const ids = (station: readonly Sensor[]): readonly string[] =>
      childEntriesForGroup(own, 'gateway', station).map((e) => e.sensorId)
    expect(ids([live('weather-station', '8E:0x02')])).toEqual(['C1:0x0E', 'C1:0x14', 'B2:0xA1'])
    expect(ids([live('weather-station', '8E:0x0E'), live('weather-station', '8E:0x14')])).toEqual([
      'B2:0xA1',
    ])
  })
})
