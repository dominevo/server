/**
 * The automatic lists and computed values of a dashboard (planning#765): what is not read is never
 * "nothing" or 0, nobody learns of a device they do not see, and ten people cost one read.
 */
import type {
  IScopedLogger,
  ReadingQuantity,
  ResolvedWidget,
  ResolveWidgetItem,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type {
  DeviceListPort,
  DeviceManagerPort,
  SectionDevice,
} from '../../camera-controls/linked-set.js'
import { houseFacts } from '../device-facts.js'
import { type DeviceStatesPort, type FleetPorts, fleetReader } from '../fleet-snapshot.js'
import { resolveWidgets } from '../resolve-widgets.js'
import { LOST_READ_MS, READ_TIMEOUT_MS, type SharedReadClock, sharedRead } from '../shared-read.js'

type Slice = Record<string, unknown>
interface Device extends Partial<SectionDevice> {
  readonly id: number
  readonly slices: Readonly<Record<string, Slice | null>>
}

const logger: IScopedLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: () => logger,
  withTags: () => logger,
}

const light = (
  id: number,
  name: string,
  on: boolean | null,
  over: Partial<Device> = {},
): Device => ({
  id,
  name,
  type: 'light',
  slices: { switch: on === null ? null : { on, lastChangedAt: id } },
  ...over,
})
const thermometer = (
  id: number,
  temperature: number | null,
  over: Partial<Device> = {},
): Device => ({
  id,
  name: `T${id}`,
  type: 'sensor',
  slices: { 'temperature-sensor': { temperature } },
  ...over,
})

const QUANTITY: Readonly<Record<string, ReadingQuantity>> = {
  // Numbers without a unit.
  'pet-feeder': 'none',
  'temperature-sensor': 'temperature',
  'power-meter': 'power',
  // The device says which, and these do not.
  'numeric-sensor': 'device',
}

function house(devices: readonly Device[], unit?: string) {
  const deviceList: DeviceListPort = {
    listAll: async () =>
      devices.map(({ slices: _slices, ...d }) => ({
        name: `D${d.id}`,
        isCamera: false,
        disabled: false,
        online: true,
        ...d,
      })),
    listAreas: async () => [
      { id: 'hall', name: 'Hall', type: 'room', parentId: null },
      { id: 'attic', name: 'Attic', type: 'room', parentId: null },
    ],
  }
  const states: DeviceStatesPort = {
    getAllSnapshots: async () =>
      Object.fromEntries(
        devices.map((d) => [
          d.id,
          Object.fromEntries(
            Object.entries(d.slices).flatMap(([cap, slice]) => (slice ? [[cap, slice]] : [])),
          ),
        ]),
      ),
  }
  const not = (): never => {
    throw new Error('not asked here')
  }
  const manager: DeviceManagerPort = {
    getLinkedDevices: not,
    setTileChoice: not,
    getBindings: not,
    getDeviceStatusAggregate: not,
    getDeviceStatusAggregateBatch: not,
    getRoleDisplayDefaults: async () => ({ defaults: {} }),
    getDevice: async () => ({
      features: [],
      disabled: false,
      type: 'sensor',
      ...(unit === undefined ? {} : { display: { unit } }),
    }),
    getBindingsBatch: async ({ deviceIds }) =>
      devices
        .filter(({ id }) => deviceIds.includes(id))
        .map((d) => ({
          deviceId: d.id,
          entries: Object.keys(d.slices).map((capName) => ({ capName })),
        })),
    getWireableFields: async ({ deviceId }) => ({
      caps: Object.entries(devices.find(({ id }) => id === deviceId)?.slices ?? {}).map(
        ([cap, slice]) => ({
          cap,
          fields: Object.keys(slice ?? {})
            .filter((path) => path !== 'token')
            .map((path) => ({ path, quantity: QUANTITY[cap] })),
        }),
      ),
    }),
  }
  return { deviceList, states, manager }
}

/** The time stands at what `now` says and nothing in it ever runs out. */
const reader = (ports: FleetPorts, now: () => number) =>
  fleetReader(ports, logger, { now, after: () => () => undefined })

async function ask(
  devices: readonly Device[],
  items: readonly ResolveWidgetItem[],
  sees: (id: number) => boolean = () => true,
  unit?: string,
) {
  const { deviceList, states, manager } = house(devices, unit)
  const ports = {
    deviceList: () => deviceList,
    deviceStates: () => states,
    deviceManager: () => manager,
  }
  const fleet = await reader(ports, () => 0)()
  return resolveWidgets({ fleet, sees, now: () => 0 }, items)
}
const one = async (...args: Parameters<typeof ask>): Promise<ResolvedWidget | undefined> =>
  (await ask(...args)).widgets[0]

const lightsOn = (over: Readonly<Record<string, unknown>> = {}): ResolveWidgetItem => ({
  widgetId: 'on',
  widget: 'auto-list',
  config: {
    rule: { kind: 'light', test: 'active' },
    sort: 'name',
    limit: 10,
    empty: 'say',
    ...over,
  },
})
const temperatures = (
  op: string,
  ids: readonly number[],
  over: Readonly<Record<string, unknown>> = {},
): ResolveWidgetItem => ({
  widgetId: 'value',
  widget: 'computed-value',
  config: {
    op,
    inputs: ids.map((deviceId) => ({
      name: `t${deviceId}`,
      deviceId,
      cap: 'temperature-sensor',
      path: 'temperature',
    })),
    ...over,
  },
})

/** A clock that stands still until it is told. */
function clocked() {
  let now = 10_000
  let timers: readonly { readonly at: number; readonly run: () => void }[] = []
  const to = async (at: number): Promise<void> => {
    now = at
    const due = timers.filter((timer) => timer.at <= at)
    timers = timers.filter((timer) => timer.at > at)
    for (const { run } of due) run()
    await new Promise((resolve) => setImmediate(resolve))
  }
  const clock: SharedReadClock = {
    now: () => now,
    after: (ms, run) => {
      const timer = { at: now + ms, run }
      timers = [...timers, timer]
      return () => {
        timers = timers.filter((one) => one !== timer)
      }
    },
  }
  return { clock, to, waiting: () => timers.length }
}

describe('an automatic list', () => {
  it('reads what the code chose, whatever else the rule or the widget names', async () => {
    const devices = ['hunter2', 'other'].map(
      (secret, i): Device => ({
        id: i + 1,
        name: secret,
        type: 'light',
        slices: { switch: { on: true, secret }, 'stream-catalog': { main: secret } },
      }),
    )
    const plain = await one(devices, [lightsOn()])
    expect(plain).toMatchObject({ matched: 2 })
    for (const cap of ['switch', 'stream-catalog']) {
      const smuggled = {
        cap,
        fieldPath: cap === 'switch' ? 'secret' : 'main',
        path: 'secret',
        operator: 'contains',
        value: 'hunter2',
      }
      const rule = { kind: 'light', test: 'active', ...smuggled }
      expect(await one(devices, [lightsOn({ ...smuggled, rule })])).toEqual(plain)
      const count = { widgetId: 'n', widget: 'computed-value' as const }
      expect(
        await one(devices, [{ ...count, config: { op: 'count', rule, ...smuggled } }]),
      ).toMatchObject({ value: 2, used: 2, total: 2 })
    }
  })

  it('says how many it could not read instead of "nothing"', async () => {
    const devices = [
      light(1, 'A', false),
      light(2, 'B', null),
      light(3, 'C', true, { online: false }),
    ]
    expect(await one(devices, [lightsOn()])).toEqual({
      kind: 'list',
      widgetId: 'on',
      rows: [],
      unit: '',
      decimals: null,
      matched: 0,
      checked: 3,
      unread: 2,
    })
  })

  it('tells nothing of a device the person does not see', async () => {
    const devices = [light(1, 'A', true), light(2, 'B', true), light(3, 'C', null)]
    const { widgets, watch } = await ask(devices, [lightsOn({ limit: 1 })], (id) => id === 2)
    expect(widgets).toEqual([
      expect.objectContaining({
        rows: [{ deviceId: 2, room: null, value: null }],
        matched: 1,
        checked: 1,
        unread: 0,
      }),
    ])
    expect(watch).toEqual([2])
  })

  it('gives what it compared and the room, for a lock its battery and not its bolt', async () => {
    const lock: Device = {
      id: 5,
      name: 'Door',
      type: 'lock',
      areaId: 'hall',
      slices: { 'lock-control': { state: 'locked' }, battery: { level: 14 } },
    }
    const rule = { kind: 'battery', test: { operator: 'lt', value: 20 } }
    expect(await one([lock], [lightsOn({ rule, sort: 'value' })])).toMatchObject({
      rows: [{ deviceId: 5, room: 'Hall', value: 14 }],
      unit: '%',
    })
  })

  it('leaves out what the operator hid or switched off', async () => {
    const devices = [
      light(1, 'A', true, { disabled: true }),
      light(2, 'B', true, { display: { hidden: true } }),
      light(3, 'C', true),
    ]
    expect(await one(devices, [lightsOn()])).toMatchObject({ rows: [{ deviceId: 3 }], checked: 1 })
  })

  it('sorts, then cuts, and still counts what it cut', async () => {
    const devices = [
      light(1, 'Lamp 10', true, { areaId: 'hall' }),
      light(2, 'Lamp 9', true),
      light(3, 'Desk', true, { areaId: 'attic' }),
      light(4, 'Shelf', true, { groupParentId: 3 }),
    ]
    const order = async (over: Readonly<Record<string, unknown>>) => {
      const list = await one(devices, [lightsOn(over)])
      return list?.kind === 'list' ? list.rows.map(({ deviceId }) => deviceId) : null
    }
    expect(await order({ sort: 'name' })).toEqual([3, 2, 1, 4])
    // The shelf is in the room of the device it is folded under; no room comes last.
    expect(await order({ sort: 'room' })).toEqual([3, 4, 1, 2])
    expect(await order({ sort: 'changed' })).toEqual([4, 3, 2, 1])
    expect(await one(devices, [lightsOn({ limit: 2 })])).toMatchObject({
      rows: [{ deviceId: 3 }, { deviceId: 2 }],
      matched: 4,
    })
  })

  it('says nothing of the room of a parent the person does not see', async () => {
    const devices: readonly Device[] = [
      { id: 1, name: 'Cabinet', type: 'container', areaId: 'attic', slices: {} },
      light(2, 'Lamp', true, { groupParentId: 1 }),
      light(3, 'Desk', true, { areaId: 'hall' }),
    ]
    const inAttic = (mode: string) =>
      lightsOn({ rule: { kind: 'light', test: 'active', rooms: { mode, ids: ['attic'] } } })
    const items = [lightsOn({ sort: 'room' }), inAttic('only'), inAttic('except')]
    const lamp = { deviceId: 2, value: null }
    const desk = { deviceId: 3, room: 'Hall', value: null }

    const all = await ask(devices, items)
    expect(all.widgets).toMatchObject([
      { rows: [{ ...lamp, room: 'Attic' }, desk] },
      { rows: [{ ...lamp, room: 'Attic' }], checked: 1 },
      { rows: [desk], checked: 1 },
    ])
    const guest = await ask(devices, items, (id) => id !== 1)
    expect(guest.widgets).toMatchObject([
      { rows: [desk, { ...lamp, room: null }] },
      { rows: [], checked: 0 },
      { rows: [desk, { ...lamp, room: null }], checked: 2 },
    ])
    expect(JSON.stringify(guest)).not.toMatch(/attic/i)
  })

  it('reports what did not answer also when the rule tests nothing', async () => {
    const rule = { kind: 'battery', test: 'any' }
    const lock = (id: number, level: number | null): Device => ({
      id,
      type: 'lock',
      slices: { 'lock-control': { state: 'locked' }, battery: { level } },
    })
    expect(await one([lock(1, 80), lock(2, null)], [lightsOn({ rule })])).toMatchObject({
      rows: [{ deviceId: 1, value: 80 }],
      matched: 1,
      checked: 2,
      unread: 1,
    })
  })

  it('puts the furthest over a limit first, and the lowest under one', async () => {
    const devices = [thermometer(1, 25), thermometer(2, 31), thermometer(3, 28)]
    const by = async (operator: string, value: number) => {
      const rule = { kind: 'temperature', test: { operator, value } }
      const list = await one(devices, [lightsOn({ rule, sort: 'value' })])
      return list?.kind === 'list' ? list.rows.map(({ deviceId }) => deviceId) : null
    }
    expect(await by('gt', 20)).toEqual([2, 3, 1])
    expect(await by('lt', 40)).toEqual([1, 3, 2])
  })
})

describe('a computed value', () => {
  it('marks what is missing, and gives no sum without a member', async () => {
    const devices = [thermometer(1, 20), thermometer(2, null), thermometer(3, 24)]
    expect(await one(devices, [temperatures('mean', [1, 2, 3])])).toEqual({
      kind: 'value',
      widgetId: 'value',
      value: 22,
      unit: '°C',
      baseUnit: '°C',
      decimals: null,
      tone: 'normal',
      used: 2,
      total: 3,
    })
    expect(await one(devices, [temperatures('sum', [1, 2, 3])])).toMatchObject({
      value: null,
      reason: 'unread',
      used: 2,
      total: 3,
    })
  })

  it('takes a device the person does not see, or one that is gone, for not read', async () => {
    const devices = [thermometer(1, 20), thermometer(2, 90)]
    const { widgets, watch } = await ask(
      devices,
      [temperatures('max', [1, 2, 99])],
      (id) => id !== 2,
    )
    expect(widgets[0]).toMatchObject({ value: 20, used: 1, total: 3 })
    expect(watch).toEqual([1])
  })

  it('does not count an offline thermometer', async () => {
    const devices = [thermometer(1, 20), thermometer(2, 5, { online: false })]
    expect(await one(devices, [temperatures('min', [1, 2])])).toMatchObject({ value: 20, used: 1 })
  })

  it('shows the unit of the household, with the thresholds in the base unit', async () => {
    const devices = [thermometer(1, 30), thermometer(2, 20)]
    const thresholds = [{ from: 9, tone: 'warning' }]
    // 10 °C apart is 18 °F apart, not 50.
    expect(
      await one(devices, [temperatures('difference', [1, 2], { thresholds })], undefined, '°F'),
    ).toMatchObject({ value: 18, unit: '°F', tone: 'warning' })
  })

  it('is given in the unit chosen for it, when the readings have it', async () => {
    const devices = [thermometer(1, 30), thermometer(2, 20)]
    const chosen = temperatures('mean', [1, 2], { unit: '°F' })
    expect(await one(devices, [chosen])).toMatchObject({ value: 77, unit: '°F', baseUnit: '°C' })
    const wrong = temperatures('mean', [1, 2], { unit: 'kW' })
    expect(await one(devices, [wrong])).toMatchObject({ value: 25, unit: '°C' })
  })

  it('does not mix a temperature with a power', async () => {
    const plug: Device = { id: 2, type: 'switch', slices: { 'power-meter': { power: 100 } } }
    const mixed = temperatures('sum', [1])
    const config = {
      op: 'sum',
      inputs: [
        { name: 'a', deviceId: 1, cap: 'temperature-sensor', path: 'temperature' },
        { name: 'b', deviceId: 2, cap: 'power-meter', path: 'power' },
      ],
    }
    const devices = [thermometer(1, 20), plug]
    expect(await one(devices, [{ ...mixed, config }])).toMatchObject({
      value: null,
      reason: 'mixed',
    })
    const formula = { ...config, op: 'formula', expr: 'a * b', unit: 'x' }
    expect(await one(devices, [{ ...mixed, config: formula }])).toMatchObject({
      value: 2000,
      unit: 'x',
    })
  })

  it('puts no two readings together when what they measure is not known', async () => {
    const sensor = (id: number, value: number): Device => ({
      id,
      type: 'sensor',
      slices: { 'numeric-sensor': { value } },
    })
    const devices = [sensor(1, 400), sensor(2, 230), thermometer(3, 20)]
    const of = (op: string, ids: readonly number[]): ResolveWidgetItem => ({
      widgetId: 'value',
      widget: 'computed-value',
      config: {
        op,
        inputs: ids.map((deviceId) => ({
          name: `n${deviceId}`,
          deviceId,
          ...(deviceId === 3
            ? { cap: 'temperature-sensor', path: 'temperature' }
            : { cap: 'numeric-sensor', path: 'value' }),
        })),
      },
    })
    const none = { value: null, unit: '', tone: 'normal', reason: 'unknown' }
    for (const op of ['sum', 'mean', 'median', 'min', 'max', 'difference']) {
      expect(await one(devices, [of(op, [1, 2])]), op).toMatchObject(none)
    }
    expect(await one(devices, [of('sum', [1, 3])])).toMatchObject(none)
    // Alone it is put together with nothing.
    expect(await one(devices, [of('sum', [1])])).toMatchObject({ value: 400 })
  })

  it('puts readings without a unit together only when they are the same reading', async () => {
    const feeder = (id: number, foodLevel: number, errorCode: number): Device => ({
      id,
      type: 'pet-feeder',
      slices: { 'pet-feeder': { foodLevel, errorCode } },
    })
    const devices = [feeder(1, 3, 40), feeder(2, 5, 0), thermometer(3, 20)]
    const of = (op: string, inputs: readonly (readonly [number, string])[], expr?: string) =>
      one(devices, [
        {
          widgetId: 'value',
          widget: 'computed-value',
          config: {
            op,
            ...(expr !== undefined && { expr }),
            inputs: inputs.map(([deviceId, path], i) => ({
              name: 'ab'.charAt(i),
              deviceId,
              cap: deviceId === 3 ? 'temperature-sensor' : 'pet-feeder',
              path,
            })),
          },
        },
      ])
    for (const op of ['sum', 'mean', 'median', 'min', 'max', 'difference']) {
      const apart = await of(op, [
        [1, 'foodLevel'],
        [1, 'errorCode'],
      ])
      expect(apart, op).toMatchObject({ value: null, reason: 'mixed' })
    }
    const both = [
      [1, 'foodLevel'],
      [2, 'foodLevel'],
    ] as const
    expect(await of('sum', both)).toMatchObject({ value: 8, unit: '' })
    expect(await of('mean', both)).toMatchObject({ value: 4 })
    // Who writes a formula says themselves how they go together.
    const written = [
      [1, 'foodLevel'],
      [1, 'errorCode'],
    ] as const
    expect(await of('formula', written, 'a + b')).toMatchObject({ value: 43 })
  })

  it('reads only what the device offers as a reading', async () => {
    const odd: Device = {
      id: 1,
      type: 'sensor',
      slices: { 'temperature-sensor': { temperature: 1, token: 42 } },
    }
    const item = temperatures('sum', [1])
    const config = {
      op: 'sum',
      inputs: [{ name: 'a', deviceId: 1, cap: 'temperature-sensor', path: 'token' }],
    }
    expect(await one([odd], [{ ...item, config }])).toMatchObject({ value: null, used: 0 })
  })

  it('gives no sum when one of its devices was removed, and says how many are left', async () => {
    const item = temperatures('sum', [1, 2])
    const inputs = [
      { name: 'a', deviceId: 1, cap: 'temperature-sensor', path: 'temperature' },
      { name: 'b', deviceId: null, cap: 'temperature-sensor', path: 'temperature' },
      { name: 'c', deviceId: null, cap: 'temperature-sensor', path: 'temperature' },
    ]
    const of = (op: string) => one([thermometer(1, 20)], [{ ...item, config: { op, inputs } }])
    expect(await of('sum')).toMatchObject({ value: null, used: 1, total: 3, reason: 'unread' })
    expect(await of('mean')).toMatchObject({ value: 20, used: 1, total: 3 })
  })

  it('never gives a formula the credentials of an address', async () => {
    const camera: Device = {
      id: 1,
      type: 'sensor',
      slices: { 'temperature-sensor': { link: 'rtsp://someone:hunter2@camera.test/live' } },
    }
    const matches = async (address: string) => {
      const config = {
        op: 'formula',
        inputs: [{ name: 'a', deviceId: 1, cap: 'temperature-sensor', path: 'link' }],
        expr: `a == '${address}' ? 1 : 0`,
      }
      return one([camera], [{ ...temperatures('sum', [1]), config }])
    }
    expect(await matches('rtsp://someone:hunter2@camera.test/live')).toMatchObject({ value: 0 })
    expect(await matches('rtsp://camera.test/live')).toMatchObject({ value: 1 })
  })

  it('counts a rule on what the person sees, and gives no 0 when nothing answered', async () => {
    const count: ResolveWidgetItem = {
      widgetId: 'count',
      widget: 'computed-value',
      config: { op: 'count', rule: { kind: 'light', test: 'active' } },
    }
    const devices = [light(1, 'A', true), light(2, 'B', true), light(3, 'C', null)]
    expect(await one(devices, [count], (id) => id !== 2)).toMatchObject({
      value: 1,
      used: 1,
      total: 2,
    })
    expect(await one(devices, [count], (id) => id === 3)).toMatchObject({
      value: null,
      reason: 'unread',
    })
  })
})

describe('a page', () => {
  it('answers a widget that does not fit by itself, and the others as ever', async () => {
    const { widgets } = await ask(
      [light(1, 'A', true)],
      [lightsOn({ rule: { kind: 'unicorn', test: 'any' } }), lightsOn()],
    )
    expect(widgets.map(({ kind }) => kind)).toEqual(['invalid', 'list'])
  })

  it('reads the house once for ten people, each with their own rights', async () => {
    const { deviceList, states, manager } = house([light(1, 'A', true), light(2, 'B', true)])
    const listAll = vi.spyOn(deviceList, 'listAll')
    const { clock, to } = clocked()
    const ports = {
      deviceList: () => deviceList,
      deviceStates: () => states,
      deviceManager: () => manager,
    }
    const read = sharedRead(reader(ports, clock.now), clock)
    const asked = Promise.all(
      Array.from({ length: 10 }, async (_, person) => {
        const fleet = await read()
        const sees = (id: number): boolean => id === (person % 2) + 1
        return resolveWidgets({ fleet, sees, now: clock.now }, [lightsOn()])
      }),
    )
    await to(10_025)
    expect((await asked).map(({ watch }) => watch[0])).toEqual([1, 2, 1, 2, 1, 2, 1, 2, 1, 2])
    expect(listAll).toHaveBeenCalledOnce()
  })
})

describe('the house', () => {
  it('is held for some seconds, while the state of its devices is read every time', async () => {
    let now = 0
    const lamp = { ...light(1, 'A', true) }
    const { deviceList, manager } = house([lamp])
    const listAll = vi.spyOn(deviceList, 'listAll')
    let state: Readonly<Record<string, Slice>> = { switch: { on: true } }
    const read = reader(
      {
        deviceList: () => deviceList,
        deviceStates: () => ({ getAllSnapshots: async () => ({ 1: state }) }),
        deviceManager: () => manager,
      },
      () => now,
    )
    const outcome = async () =>
      (await read())
        .membersOf({ kind: 'light', test: 'active' }, () => true)
        .map((one) => one.outcome)
    expect(await outcome()).toEqual(['match'])
    now = 5_000
    state = { switch: { on: false } }
    expect(await outcome()).toEqual(['miss'])
    // The list of devices still says it is there: what the device says of itself comes first.
    state = { switch: { on: true }, 'device-status': { online: false } }
    expect(await outcome()).toEqual(['unread'])
    expect(listAll).toHaveBeenCalledOnce()
    now = 10_000
    await outcome()
    expect(listAll).toHaveBeenCalledTimes(2)
  })

  it('that took longer than anybody waits still answers who asks at the next interval', async () => {
    const { clock, to } = clocked()
    const { deviceList, states, manager } = house([light(1, 'A', true)])
    const list = deviceList.listAll
    const listAll = vi.spyOn(deviceList, 'listAll')
    listAll.mockImplementation(async (input) => {
      await new Promise<void>((resolve) => clock.after(12_000, resolve))
      return list(input)
    })
    const ports = {
      deviceList: () => ({ ...deviceList, listAll }),
      deviceStates: () => states,
      deviceManager: () => manager,
    }
    const read = sharedRead(reader(ports, clock.now), clock)
    const first = expect(read()).rejects.toThrow('could not be read in time')
    await to(10_025)
    await to(20_000)
    await first
    await to(22_025)
    // A page asks every half a minute.
    await to(40_000)
    const next = read()
    await to(40_025)
    expect((await next).devices.size).toBe(1)
    expect(listAll).toHaveBeenCalledOnce()
    // It is not kept for good.
    await to(63_000)
    const later = expect(read()).rejects.toThrow('could not be read in time')
    await to(63_025)
    await to(73_000)
    await later
    expect(listAll).toHaveBeenCalledTimes(2)
  })

  it('is held from the end of its read, and one that ends late does not replace a newer one', async () => {
    let now = 0
    const { deviceList, states, manager } = house([light(1, 'A', true)])
    const ends: (() => void)[] = []
    const list = deviceList.listAll
    const listAll = vi.spyOn(deviceList, 'listAll')
    listAll.mockImplementation(async () => {
      await new Promise<void>((resolve) => ends.push(resolve))
      return []
    })
    const read = reader(
      {
        deviceList: () => ({ ...deviceList, listAll }),
        deviceStates: () => states,
        deviceManager: () => manager,
      },
      () => now,
    )
    const lost = read()
    now = 61_000
    const newer = read()
    listAll.mockImplementation(list)
    now = 65_000
    ends[1]?.()
    await newer
    now = 66_000
    ends[0]?.()
    await lost
    now = 74_999
    await read()
    expect(listAll).toHaveBeenCalledTimes(2)
    now = 75_000
    await read()
    expect(listAll).toHaveBeenCalledTimes(3)
  })

  it('that could not be read is not held', async () => {
    const { deviceList, states, manager } = house([light(1, 'A', true)])
    vi.spyOn(deviceList, 'listAll').mockRejectedValueOnce(new Error('busy'))
    const read = reader(
      { deviceList: () => deviceList, deviceStates: () => states, deviceManager: () => manager },
      () => 0,
    )
    await expect(read()).rejects.toThrow('busy')
    expect((await read()).devices.size).toBe(1)
  })

  it('is asked once what its devices offer, whoever looks, until it is read again', async () => {
    const { deviceList, states, manager } = house([thermometer(1, 20), thermometer(2, 30)])
    const offers = vi.spyOn(manager, 'getWireableFields')
    const info = vi.spyOn(manager, 'getDevice')
    const roles = vi.spyOn(manager, 'getRoleDisplayDefaults')
    let now = 0
    const read = reader(
      { deviceList: () => deviceList, deviceStates: () => states, deviceManager: () => manager },
      () => now,
    )
    const max = async (sees: (id: number) => boolean) =>
      (
        await resolveWidgets({ fleet: await read(), sees, now: () => now }, [
          temperatures('max', [1, 2]),
        ])
      ).widgets[0]
    offers.mockRejectedValueOnce(new Error('busy'))
    expect(await max((id) => id === 1)).toMatchObject({ value: null, used: 0 })
    // What failed is not held, and nobody asks of a device this person does not see.
    expect(await max((id) => id === 1)).toMatchObject({ value: 20, used: 1 })
    expect(offers.mock.calls.map(([{ deviceId }]) => deviceId)).toEqual([1, 1])
    now = 5_000
    expect(await max(() => true)).toMatchObject({ value: 30, used: 2 })
    // Held for everybody, and still nobody's who does not see it.
    expect(await max((id) => id === 1)).toMatchObject({ value: 20, used: 1 })
    expect(offers).toHaveBeenCalledTimes(3)
    expect(info).toHaveBeenCalledTimes(3)
    expect(roles).toHaveBeenCalledOnce()
    now = 10_000
    await max(() => true)
    expect(offers).toHaveBeenCalledTimes(5)
  })
})

describe('what a device offers', () => {
  it('is refused when the answer does not come, and asked again by the next', async () => {
    const { clock, to } = clocked()
    const { manager } = house([thermometer(1, 20)])
    const info = vi.spyOn(manager, 'getDevice')
    const roles = vi.spyOn(manager, 'getRoleDisplayDefaults')
    info.mockReturnValueOnce(new Promise(() => undefined))
    roles.mockReturnValueOnce(new Promise(() => undefined))
    const facts = houseFacts(manager, logger, clock)
    const refused = [facts.factsOf(1), facts.factsOf(1), facts.roleDefaults()].map((asked) =>
      expect(asked).rejects.toThrow('could not be read in time'),
    )
    await to(10_000 + READ_TIMEOUT_MS)
    await Promise.all(refused)
    expect(info).toHaveBeenCalledOnce()
    expect((await facts.factsOf(1))?.fields.size).toBe(1)
    expect(await facts.roleDefaults()).toEqual({})
    expect(info).toHaveBeenCalledTimes(2)
    expect(roles).toHaveBeenCalledTimes(2)
  })
})

describe('the shared read', () => {
  it('never answers with a read older than the question, and starts one a second', async () => {
    const { clock, to } = clocked()
    let state = 'before'
    const starts: number[] = []
    const read = sharedRead(async () => {
      starts.push(clock.now())
      return state
    }, clock)
    const first = read()
    await to(10_025)
    expect(await first).toBe('before')
    state = 'after'
    const late = [read(), read()]
    await to(11_024)
    expect(starts).toEqual([10_025])
    await to(11_025)
    expect(await Promise.all(late)).toEqual(['after', 'after'])
    expect(starts).toEqual([10_025, 11_025])
  })

  it('tries again after a read that failed', async () => {
    const { clock, to } = clocked()
    const once = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('away'))
    const read = sharedRead(once.mockResolvedValue('here'), clock)
    const failed = read()
    failed.catch(() => undefined)
    await to(10_025)
    await expect(failed).rejects.toThrow('away')
    const next = read()
    await to(12_000)
    expect(await next).toBe('here')
  })

  it('never has two on their way, and who asks meanwhile gets one that starts later', async () => {
    const { clock, to } = clocked()
    const ends: ((state: string) => void)[] = []
    const read = sharedRead(() => new Promise<string>((done) => ends.push(done)), clock)
    const first = read()
    await to(10_025)
    const late = read()
    await to(15_000)
    expect(ends).toHaveLength(1)
    ends[0]?.('slow')
    await to(15_001)
    expect(await first).toBe('slow')
    expect(ends).toHaveLength(2)
    ends[1]?.('fresh')
    expect(await late).toBe('fresh')
  })

  it('says it could not read when the answer does not come, and gives a lost read up', async () => {
    const { clock, to, waiting } = clocked()
    const starts: number[] = []
    const read = sharedRead(() => {
      starts.push(clock.now())
      return starts.length === 1 ? new Promise<string>(() => undefined) : Promise.resolve('here')
    }, clock)
    const refused = async (from: number): Promise<void> => {
      const asked = read()
      const said = expect(asked).rejects.toThrow('could not be read in time')
      await to(from + 25)
      await to(from + READ_TIMEOUT_MS)
      await said
    }
    await refused(10_000)
    // Still on its way: nobody waits for ever, and no second one is started beside it.
    await refused(clock.now())
    expect(starts).toHaveLength(1)
    await to(10_025 + LOST_READ_MS)
    expect(starts).toHaveLength(2)
    const next = read()
    await to(clock.now() + 1_000)
    expect(await next).toBe('here')
    expect(waiting()).toBe(0)
  })
})
