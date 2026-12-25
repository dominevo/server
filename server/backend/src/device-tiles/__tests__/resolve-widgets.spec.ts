/**
 * The automatic lists and computed values of a dashboard (planning#765): what is not read is never
 * "nothing" or 0, nobody learns of a device they do not see, and ten people cost one read.
 */
import type { IScopedLogger, ResolvedWidget, ResolveWidgetItem } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type {
  DeviceListPort,
  DeviceManagerPort,
  SectionDevice,
} from '../../camera-controls/linked-set.js'
import { type DeviceStatesPort, fleetReader, sharedRead } from '../fleet-snapshot.js'
import { resolveWidgets } from '../resolve-widgets.js'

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

const QUANTITY: Readonly<Record<string, 'temperature' | 'power'>> = {
  'temperature-sensor': 'temperature',
  'power-meter': 'power',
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
  const fleet = await fleetReader(ports, () => 0)()
  return resolveWidgets({ fleet, deviceManager: manager, sees, now: () => 0, logger }, items)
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

describe('an automatic list', () => {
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

  it('judges one rule once for ten people, each with their own rights', async () => {
    const { deviceList, states, manager } = house([light(1, 'A', true), light(2, 'B', true)])
    const listAll = vi.spyOn(deviceList, 'listAll')
    let now = 0
    const read = sharedRead(
      fleetReader(
        {
          deviceList: () => deviceList,
          deviceStates: () => states,
          deviceManager: () => manager,
        },
        () => now,
      ),
      { now: () => now, wait: async (ms) => void (now += ms) },
    )
    const answers = await Promise.all(
      Array.from({ length: 10 }, async (_, person) => {
        const fleet = await read()
        const sees = (id: number): boolean => id === (person % 2) + 1
        return resolveWidgets({ fleet, deviceManager: manager, sees, now: () => now, logger }, [
          lightsOn(),
        ])
      }),
    )
    expect(listAll).toHaveBeenCalledOnce()
    expect(answers.map(({ watch }) => watch[0])).toEqual([1, 2, 1, 2, 1, 2, 1, 2, 1, 2])
  })
})

describe('the house', () => {
  it('is held for some seconds, while the state of its devices is read every time', async () => {
    let now = 0
    const lamp = { ...light(1, 'A', true) }
    const { deviceList, manager } = house([lamp])
    const listAll = vi.spyOn(deviceList, 'listAll')
    let state: Readonly<Record<string, Slice>> = { switch: { on: true } }
    const read = fleetReader(
      {
        deviceList: () => deviceList,
        deviceStates: () => ({ getAllSnapshots: async () => ({ 1: state }) }),
        deviceManager: () => manager,
      },
      () => now,
    )
    const outcome = async () =>
      (await read()).judged({ kind: 'light', test: 'active' }).map((one) => one.outcome)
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

  it('that could not be read is not held', async () => {
    const { deviceList, states, manager } = house([light(1, 'A', true)])
    vi.spyOn(deviceList, 'listAll').mockRejectedValueOnce(new Error('busy'))
    const read = fleetReader(
      { deviceList: () => deviceList, deviceStates: () => states, deviceManager: () => manager },
      () => 0,
    )
    await expect(read()).rejects.toThrow('busy')
    expect((await read()).devices.size).toBe(1)
  })
})

describe('the shared read', () => {
  function clocked() {
    let now = 10_000
    const waits: { readonly at: number; readonly go: () => void }[] = []
    const to = async (at: number): Promise<void> => {
      now = at
      for (const w of waits.splice(0)) {
        if (w.at <= at) w.go()
        else waits.push(w)
      }
      await new Promise((resolve) => setImmediate(resolve))
    }
    const wait = (ms: number): Promise<void> =>
      new Promise((go) => waits.push({ at: now + ms, go }))
    return { clock: { now: () => now, wait }, to }
  }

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
})
