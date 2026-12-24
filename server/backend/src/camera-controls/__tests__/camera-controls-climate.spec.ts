/**
 * A thermostat and a water heater under a camera (planning#1524): the family, the mode as the
 * state, the one tap that turns it off or back to the mode it last ran, and the tile's own
 * temperatures.
 *
 * Disarm (each makes a case below fail): read the family after `switch`; start any mode but the
 * one the device page's power button starts (`climateOnModeOf`, `waterHeaterOnModeOf`); take the
 * mode of a run from the phone; accept a mode action the list never offered; build `thermal` anywhere but the tile's
 * function; hash a temperature or a direction into the version.
 */
import {
  buildHeroModel,
  climateOnModeOf,
  CameraControlsListForResultSchema,
  projectDeviceTile,
  type CameraControlDeviceEntry,
  type CapCaller,
  type IScopedLogger,
  type LinkedDevice,
  type TileThermal,
  type UserScope,
  waterHeaterOnModeOf,
} from '@dominevo/types'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { tileShownByDefault } from '../../device-tiles/device-tiles-provider.js'
import { isShownInNotification } from '../quick-control.js'
import { createCameraControlsProvider, type DeviceStatePort } from '../camera-controls-provider.js'
import type {
  ActionsPort,
  DeviceManagerPort,
  LinkedSubject,
  ShownDeviceInfo,
} from '../linked-set.js'

/** The example the phone is built against (copied to the Viewer): the hub must answer exactly this. */
const golden: unknown = JSON.parse(
  readFileSync(new URL('./climate-controls-example.json', import.meta.url), 'utf8'),
)

const CAMERA = 10
const CALLER: CapCaller = { userId: 'u-alice', isAdmin: false }
const ADMIN: LinkedSubject = { username: 'root', isAdmin: true, scopes: [] }

/** A thermostat slice; `over` is what the case is about. */
const climate = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  mode: 'heat',
  availableModes: ['off', 'heat', 'cool', 'auto'],
  fanMode: '',
  availableFanModes: [],
  preset: '',
  availablePresets: [],
  target: 21,
  targetHigh: null,
  targetLow: null,
  targetHumidity: null,
  currentTemp: 20.94,
  currentHumidity: 48,
  swingVertical: null,
  swingHorizontal: null,
  lastActiveMode: 'heat',
  lastFetchedAt: 1,
  ...over,
})

const water = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  currentTemp: 45.72,
  targetTemp: 41,
  operationMode: 'eco',
  availableModes: ['off', 'eco', 'performance'],
  away: null,
  minTemp: 30,
  maxTemp: 60,
  lastActiveMode: 'eco',
  lastChangedAt: 1,
  ...over,
})

/** One linked device of the camera. */
interface Linked {
  readonly id: number
  readonly name: string
  readonly type: string
  readonly caps: readonly string[]
  /** The status per cap; `'throws'` = the read fails. */
  readonly statuses: Readonly<Record<string, unknown>> | 'throws'
  readonly online?: boolean
  readonly parentDeviceId?: number
}

const thermostat = (id: number, name: string, over: Partial<Linked> = {}): Linked => ({
  id,
  name,
  type: 'climate',
  caps: ['climate-control'],
  statuses: { 'climate-control': climate() },
  ...over,
})

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

/** A provider's own status: the mirror alone records the last running mode. */
function withoutMirrorFields(slice: unknown): unknown {
  if (!isRecord(slice)) return slice ?? null
  const { lastActiveMode: _mirrorOnly, ...own } = slice
  return own
}

interface World {
  readonly calls: { deviceId: number; cap: string; method: string; input: unknown }[]
  readonly logs: { message: string; tags: unknown }[]
  readonly provider: ReturnType<typeof createCameraControlsProvider>
  readonly deviceManager: DeviceManagerPort
}

function world(devices: readonly Linked[], subject: LinkedSubject | null = ADMIN): World {
  const calls: World['calls'] = []
  const logs: World['logs'] = []
  const byId = new Map(devices.map((d) => [d.id, d]))
  const infoOf = (d: Linked): ShownDeviceInfo => ({
    features: [],
    disabled: false,
    type: d.type,
    online: d.online ?? true,
    ...(d.parentDeviceId === undefined ? {} : { parentDeviceId: d.parentDeviceId }),
  })
  const rowOf = (deviceId: number): { deviceId: number; entries: { capName: string }[] } => ({
    deviceId,
    entries: (byId.get(deviceId)?.caps ?? []).map((capName) => ({ capName })),
  })
  const deviceManager: DeviceManagerPort = {
    getLinkedDevices: async ({ deviceId }) => ({
      devices:
        deviceId === CAMERA
          ? devices.map(
              (d): LinkedDevice => ({ deviceId: d.id, name: d.name, location: null, features: [] }),
            )
          : [],
    }),
    getDevice: async ({ deviceId }) => {
      if (deviceId === CAMERA) return { features: [], disabled: false, type: 'camera' }
      const device = byId.get(deviceId)
      return device === undefined ? null : infoOf(device)
    },
    setTileChoice: async () => undefined,
    getRoleDisplayDefaults: async () => ({ defaults: {} }),
    getBindings: async ({ deviceId }) => rowOf(deviceId),
    getBindingsBatch: async ({ deviceIds }) => deviceIds.map((id) => rowOf(id)),
    // What the provider itself answers: never the fields only the hub mirror keeps.
    getDeviceStatusAggregate: async ({ deviceId, caps }) => {
      const statuses = byId.get(deviceId)?.statuses ?? {}
      if (statuses === 'throws') throw new Error('status unreadable')
      return Object.fromEntries(caps.map((cap) => [cap, withoutMirrorFields(statuses[cap])]))
    },
    getDeviceStatusAggregateBatch: async () => ({}),
    getWireableFields: async () => ({ caps: [] }),
  }
  const actions: ActionsPort = {
    listForCamera: async () => [],
    getLinks: async () => ({ notificationHiddenActionIds: [] }),
    run: async () => ({ outcome: 'ran', runId: 'r1' }),
  }
  const record = (message: string, ctx?: { tags?: unknown }): void => {
    logs.push({ message, tags: ctx?.tags })
  }
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: record,
    warn: record,
    error: record,
    child: () => logger,
    withTags: () => logger,
  }
  const recorder = (deviceId: number, cap: string, method: string) => async (input: unknown) =>
    void calls.push({ deviceId, cap, method, input })
  const deviceState: DeviceStatePort = {
    getCapSlice: async ({ deviceId, capName }) => {
      const statuses = byId.get(deviceId)?.statuses ?? {}
      if (statuses === 'throws') throw new Error('mirror unreadable')
      const slice = statuses[capName]
      return isRecord(slice) ? slice : null
    },
  }
  const provider = createCameraControlsProvider({
    deviceManager: () => deviceManager,
    deviceState: () => deviceState,
    actions: () => actions,
    deviceProvider: (cap, deviceId) => ({
      setMode: recorder(deviceId, cap, 'setMode'),
      setOperationMode: recorder(deviceId, cap, 'setOperationMode'),
      setTarget: recorder(deviceId, cap, 'setTarget'),
      toggle: recorder(deviceId, cap, 'toggle'),
      setState: recorder(deviceId, cap, 'setState'),
    }),
    subject: async () => subject,
    logger,
  })
  return { calls, logs, provider, deviceManager }
}

async function entriesOf(w: World): Promise<readonly CameraControlDeviceEntry[]> {
  const { entries } = await w.provider.list({ deviceId: CAMERA, caller: CALLER })
  return entries.flatMap((e) => (e.kind === 'device' ? [e] : []))
}

async function entryOf(device: Linked): Promise<CameraControlDeviceEntry> {
  const entry = (await entriesOf(world([device]))).find((e) => e.deviceId === device.id)
  if (entry === undefined) throw new Error(`device ${device.id} is not listed`)
  return entry
}

const run = (w: World, deviceId: number, control: string) =>
  w.provider.run({
    deviceId: CAMERA,
    target: { kind: 'device', deviceId, control },
    caller: CALLER,
  })

const T = 41

describe('a thermostat under a camera', () => {
  it('is the climate family even when it also carries its power as a switch', async () => {
    const entry = await entryOf(
      thermostat(T, 'Hall thermostat', {
        caps: ['switch', 'climate-control'],
        statuses: { 'climate-control': climate(), switch: { on: true } },
      }),
    )
    expect(entry.family).toBe('climate')
    expect(entry.state).toEqual({ known: true, value: 'heat' })
    expect(entry.control?.actionId).toBe('climate.off')
  })

  it('heating: the mode is the state and one tap turns it off, without a second tap', async () => {
    const entry = await entryOf(thermostat(T, 'Hall thermostat'))
    expect(entry).toMatchObject({
      family: 'climate',
      state: { known: true, value: 'heat' },
      tone: 'heat',
      control: { kind: 'toggle', actionId: 'climate.off', label: 'Turn off' },
      confirm: false,
      guarded: false,
    })
    const w = world([thermostat(T, 'Hall thermostat')])
    expect(await run(w, T, 'climate.off')).toEqual({ status: 'ok' })
    expect(w.calls).toEqual([
      {
        deviceId: T,
        cap: 'climate-control',
        method: 'setMode',
        input: { deviceId: T, mode: 'off' },
      },
    ])
  })

  it('off with a recorded mode: one tap returns to THAT mode, read on the hub', async () => {
    const device = thermostat(T, 'Hall thermostat', {
      statuses: { 'climate-control': climate({ mode: 'off', lastActiveMode: 'cool' }) },
    })
    const entry = await entryOf(device)
    expect(entry.state).toEqual({ known: true, value: 'off' })
    expect(entry.tone).toBe('muted')
    expect(entry.control).toEqual({
      kind: 'toggle',
      actionId: 'climate.mode',
      label: 'Turn on (cool)',
    })
    const w = world([device])
    expect(await run(w, T, 'climate.mode')).toEqual({ status: 'ok' })
    expect(w.calls).toEqual([
      {
        deviceId: T,
        cap: 'climate-control',
        method: 'setMode',
        input: { deviceId: T, mode: 'cool' },
      },
    ])
  })

  it("the recorded mode is the hub mirror's: the device's own status never carries it", async () => {
    const device = thermostat(T, 'Hall thermostat', {
      statuses: { 'climate-control': climate({ mode: 'off', lastActiveMode: 'cool' }) },
    })
    const w = world([device])
    const own = await w.deviceManager.getDeviceStatusAggregate({
      deviceId: T,
      caps: ['climate-control'],
    })
    expect(own['climate-control']).not.toHaveProperty('lastActiveMode')
    expect((await entryOf(device)).control).toMatchObject({ actionId: 'climate.mode' })
  })

  it('a mirror that cannot be read is an unknown state, logged for the device', async () => {
    const w = world([thermostat(T, 'Hall thermostat', { statuses: 'throws' })])
    expect((await entriesOf(w))[0]?.state).toEqual({ known: false })
    expect(w.logs.some((l) => JSON.stringify(l.tags) === JSON.stringify({ deviceId: T }))).toBe(
      true,
    )
  })

  it('off with NO recorded mode: the mode the power button of its page starts, named in the label', async () => {
    const modes = ['off', 'cool', 'heat', 'auto'] as const
    const device = thermostat(T, 'Hall thermostat', {
      statuses: {
        'climate-control': climate({
          mode: 'off',
          lastActiveMode: undefined,
          availableModes: modes,
        }),
      },
    })
    const button = climateOnModeOf(modes, undefined)
    // Not the first listed mode: the button's own order decides.
    expect(button).toBe('auto')
    expect((await entryOf(device)).control).toEqual({
      kind: 'toggle',
      actionId: 'climate.mode',
      label: `Turn on (${button})`,
    })
    const w = world([device])
    expect(await run(w, T, 'climate.mode')).toEqual({ status: 'ok' })
    expect(w.calls.map((c) => c.input)).toEqual([{ deviceId: T, mode: button }])
  })

  it("off with a recorded mode the device no longer lists: the button's mode, never the stale one", async () => {
    const modes = ['off', 'heat'] as const
    const device = thermostat(T, 'Hall thermostat', {
      statuses: {
        'climate-control': climate({ mode: 'off', lastActiveMode: 'dry', availableModes: modes }),
      },
    })
    expect(climateOnModeOf(modes, 'dry')).toBe('heat')
    expect((await entryOf(device)).control).toMatchObject({
      actionId: 'climate.mode',
      label: 'Turn on (heat)',
    })
    const w = world([device])
    expect(await run(w, T, 'climate.mode')).toEqual({ status: 'ok' })
    expect(w.calls.map((c) => c.input)).toEqual([{ deviceId: T, mode: 'heat' }])
  })

  it('only off is listed: there is no mode to start, so no control and a run turns nothing on', async () => {
    const device = thermostat(T, 'Hall thermostat', {
      statuses: {
        'climate-control': climate({
          mode: 'off',
          lastActiveMode: 'heat',
          availableModes: ['off'],
        }),
      },
    })
    expect((await entryOf(device)).control).toBeNull()
    const w = world([device])
    expect(await run(w, T, 'climate.mode')).toEqual({ status: 'refused', reason: 'unavailable' })
    expect(w.calls).toEqual([])
  })

  it('heat and cool: the two ends are the tile range, and off is one tap away', async () => {
    const entry = await entryOf(
      thermostat(T, 'Hall thermostat', {
        statuses: {
          'climate-control': climate({
            mode: 'heat_cool',
            availableModes: ['off', 'heat_cool', 'fan_only'],
            target: null,
            targetLow: 19,
            targetHigh: 24.46,
            lastActiveMode: 'heat_cool',
          }),
        },
      }),
    )
    expect(entry.state).toEqual({ known: true, value: 'heat_cool' })
    expect(entry.control?.actionId).toBe('climate.off')
    expect(entry.thermal).toEqual({
      current: 20.9,
      target: null,
      targetRange: { low: 19, high: 24.5 },
      unit: '°C',
    })
  })

  it.each([
    'heat_cool',
    'fan_only',
    'dry',
  ])('off after %s, a mode no fixed vocabulary action sets: the same one tap returns to it', async (mode) => {
    const device = thermostat(T, 'Hall thermostat', {
      statuses: {
        'climate-control': climate({
          mode: 'off',
          lastActiveMode: mode,
          availableModes: ['off', 'heat', mode],
        }),
      },
    })
    expect((await entryOf(device)).control).toEqual({
      kind: 'toggle',
      actionId: 'climate.mode',
      label: `Turn on (${mode.replace('_', ' ')})`,
    })
    const w = world([device])
    expect(await run(w, T, 'climate.mode')).toEqual({ status: 'ok' })
    expect(w.calls.map((c) => c.input)).toEqual([{ deviceId: T, mode }])
  })

  it('running with no off mode to go to: no control', async () => {
    const entry = await entryOf(
      thermostat(T, 'Hall thermostat', {
        statuses: { 'climate-control': climate({ availableModes: ['heat', 'cool'] }) },
      }),
    )
    expect(entry.state).toEqual({ known: true, value: 'heat' })
    expect(entry.control).toBeNull()
  })

  it('a run of off is judged on the state NOW: no off mode, or an unreadable state, runs nothing', async () => {
    const noOff = world([
      thermostat(T, 'Hall thermostat', {
        statuses: { 'climate-control': climate({ availableModes: ['heat', 'cool'] }) },
      }),
    ])
    expect(await run(noOff, T, 'climate.off')).toEqual({ status: 'refused', reason: 'unavailable' })
    expect(noOff.calls).toEqual([])
    for (const statuses of ['throws', { 'climate-control': null }] as const) {
      const w = world([thermostat(T, 'Hall thermostat', { statuses })])
      expect(await run(w, T, 'climate.off')).toEqual({ status: 'refused', reason: 'unavailable' })
      expect(w.calls).toEqual([])
    }
  })

  it('a run of off on a thermostat that has an off mode sets it, also when it is already off', async () => {
    for (const mode of ['heat', 'off']) {
      const w = world([
        thermostat(T, 'Hall thermostat', { statuses: { 'climate-control': climate({ mode }) } }),
      ])
      expect(await run(w, T, 'climate.off')).toEqual({ status: 'ok' })
      expect(w.calls.map((c) => c.input)).toEqual([{ deviceId: T, mode: 'off' }])
    }
  })

  it('an EMPTY list of modes is not known yet and refuses nothing, as a lock is run without re-reading', async () => {
    const running = thermostat(T, 'Hall thermostat', {
      statuses: { 'climate-control': climate({ availableModes: [] }) },
    })
    expect((await entryOf(running)).control).toEqual({
      kind: 'toggle',
      actionId: 'climate.off',
      label: 'Turn off',
    })
    const off = world([running])
    expect(await run(off, T, 'climate.off')).toEqual({ status: 'ok' })
    expect(off.calls.map((c) => c.input)).toEqual([{ deviceId: T, mode: 'off' }])

    const stopped = thermostat(T, 'Hall thermostat', {
      statuses: {
        'climate-control': climate({ mode: 'off', availableModes: [], lastActiveMode: 'cool' }),
      },
    })
    expect((await entryOf(stopped)).control).toMatchObject({ actionId: 'climate.mode' })
    const on = world([stopped])
    expect(await run(on, T, 'climate.mode')).toEqual({ status: 'ok' })
    expect(on.calls.map((c) => c.input)).toEqual([{ deviceId: T, mode: 'cool' }])
  })

  it('a child of a container is listed once, as a thermostat', async () => {
    const CONTAINER = 900
    const w = world([
      thermostat(T, 'Hall thermostat', {
        caps: ['climate-control', 'switch'],
        parentDeviceId: CONTAINER,
        statuses: { 'climate-control': climate(), switch: { on: true } },
      }),
    ])
    expect((await entriesOf(w)).map((e) => [e.deviceId, e.family, e.name])).toEqual([
      [T, 'climate', 'Hall thermostat'],
    ])
  })

  it('a stale "turn on" on a thermostat that is already running changes nothing', async () => {
    const w = world([thermostat(T, 'Hall thermostat')])
    expect(await run(w, T, 'climate.mode')).toEqual({ status: 'refused', reason: 'unavailable' })
    expect(w.calls).toEqual([])
  })

  it('an unreadable state is unknown: no direction, no temperature, never off', async () => {
    for (const statuses of ['throws', { 'climate-control': null }] as const) {
      const device = thermostat(T, 'Hall thermostat', { statuses })
      const entry = await entryOf(device)
      expect(entry.family).toBe('climate')
      expect(entry.state).toEqual({ known: false })
      expect(entry.tone).toBe('muted')
      expect(entry.control).toBeNull()
      expect(entry.thermal).toBeUndefined()
      const w = world([device])
      expect(await run(w, T, 'climate.mode')).toEqual({ status: 'refused', reason: 'unavailable' })
      expect(w.calls).toEqual([])
    }
  })

  it('offline: it says no temperature', async () => {
    const online = await entryOf(thermostat(T, 'Hall thermostat'))
    expect(online.thermal).toEqual({ current: 20.9, target: 21, targetRange: null, unit: '°C' })
    const offline = await entryOf(thermostat(T, 'Hall thermostat', { online: false }))
    expect(offline.thermal).toBeUndefined()
    expect('thermal' in offline).toBe(false)
  })

  it.each([
    'climate.heat',
    'climate.target',
    'switch.toggle',
    'waterHeater.mode',
    'nope',
  ])('a run of %s, an id the list never offers for a thermostat, is refused and runs nothing', async (control) => {
    const w = world([
      thermostat(T, 'Hall thermostat', {
        caps: ['climate-control', 'switch'],
        statuses: {
          'climate-control': climate({ mode: 'off' }),
          switch: { on: false },
        },
      }),
    ])
    expect(await run(w, T, control)).toEqual({ status: 'refused', reason: 'not-linked' })
    expect(w.calls).toEqual([])
  })

  it('is in the notification unless the operator hides it, as a linked switch is', async () => {
    const w = world([thermostat(T, 'Hall thermostat')])
    const { entries } = await w.provider.list({
      deviceId: CAMERA,
      includeHidden: true,
      caller: CALLER,
    })
    expect(entries).toMatchObject([{ deviceId: T, notification: { shown: true, byDefault: true } }])
    expect(await w.provider.hasLinked({ deviceId: CAMERA })).toEqual({ linked: true })
  })

  it('one default for the one stored choice: the tile list shows what this list shows', () => {
    const tile = (type: string, caps: readonly string[]) =>
      tileShownByDefault({
        cameraId: CAMERA,
        caps,
        info: { features: [], disabled: false, type, parentDeviceId: null },
      })
    const control = (caps: readonly string[]) =>
      isShownInNotification({ cameraId: CAMERA, features: caps, info: { parentDeviceId: null } })
    for (const [type, caps] of [
      ['climate', ['climate-control', 'switch']],
      ['climate', ['climate-control']],
      ['water-heater', ['water-heater']],
      ['heater', ['climate-control']],
    ] as const) {
      expect(control(caps)).toBe(true)
      expect(tile(type, caps)).toBe(control(caps))
    }
    // A device this list does not decide keeps the tile table.
    expect(tile('climate', [])).toBe(false)
  })
})

describe('a water heater under a camera', () => {
  const W = 51
  const heater = (over: Record<string, unknown> = {}, caps = ['water-heater']): Linked => ({
    id: W,
    name: 'Boiler',
    type: 'water-heater',
    caps,
    statuses: { 'water-heater': water(over), switch: { on: true } },
  })

  it('running: its mode, its water temperature, and one tap off', async () => {
    const entry = await entryOf(heater({}, ['switch', 'water-heater']))
    expect(entry).toMatchObject({
      family: 'water-heater',
      state: { known: true, value: 'eco' },
      tone: 'primary',
      control: { kind: 'toggle', actionId: 'waterHeater.off', label: 'Turn off' },
      confirm: false,
      guarded: false,
      thermal: { current: 45.7, target: 41, targetRange: null, unit: '°C' },
    })
    const w = world([heater()])
    expect(await run(w, W, 'waterHeater.off')).toEqual({ status: 'ok' })
    expect(w.calls).toEqual([
      {
        deviceId: W,
        cap: 'water-heater',
        method: 'setOperationMode',
        input: { deviceId: W, mode: 'off' },
      },
    ])
  })

  it('takes the heat tone only while its water is known to be under its target (planning#1422)', async () => {
    expect((await entryOf(heater({ currentTemp: 38 }))).tone).toBe('heat')
    expect((await entryOf(heater({ currentTemp: 38, away: true }))).tone).toBe('primary')
    expect((await entryOf(heater({ currentTemp: null }))).tone).toBe('primary')
    expect((await entryOf(heater({ currentTemp: 38, operationMode: 'off' }))).tone).toBe('muted')
  })

  it('off: returns to the recorded mode; with none, to the mode its page button starts; only off, nothing', async () => {
    const off = heater({ operationMode: 'off', lastActiveMode: 'performance' })
    expect((await entryOf(off)).control).toEqual({
      kind: 'toggle',
      actionId: 'waterHeater.mode',
      label: 'Turn on (performance)',
    })
    const w = world([off])
    expect(await run(w, W, 'waterHeater.mode')).toEqual({ status: 'ok' })
    expect(w.calls.map((c) => [c.method, c.input])).toEqual([
      ['setOperationMode', { deviceId: W, mode: 'performance' }],
    ])

    const modes = ['off', 'performance', 'eco']
    const button = waterHeaterOnModeOf(modes, undefined)
    expect(button).toBe('eco')
    const never = heater({ operationMode: 'off', lastActiveMode: undefined, availableModes: modes })
    expect((await entryOf(never)).control).toMatchObject({ label: `Turn on (${button})` })
    const fallback = world([never])
    expect(await run(fallback, W, 'waterHeater.mode')).toEqual({ status: 'ok' })
    expect(fallback.calls.map((c) => c.input)).toEqual([{ deviceId: W, mode: button }])

    const onlyOff = heater({ operationMode: 'off', availableModes: ['off'] })
    expect((await entryOf(onlyOff)).control).toBeNull()
    expect(await run(world([onlyOff]), W, 'waterHeater.mode')).toEqual({
      status: 'refused',
      reason: 'unavailable',
    })
  })

  it('a mode it does not report is unknown', async () => {
    const entry = await entryOf(heater({ operationMode: null }))
    expect(entry.state).toEqual({ known: false })
    expect(entry.control).toBeNull()
    expect(entry.thermal).toBeUndefined()
  })

  it('a thermostat action is not runnable on it', async () => {
    const w = world([heater({ operationMode: 'off' })])
    expect(await run(w, W, 'climate.mode')).toEqual({ status: 'refused', reason: 'not-linked' })
    expect(w.calls).toEqual([])
  })
})

describe('who may see and run a thermostat (the rule of every family)', () => {
  type DeviceScope = Extract<UserScope, { type: 'device' }>
  const scope = (access: DeviceScope['access'], ids: number[]): LinkedSubject => ({
    username: 'alice',
    isAdmin: false,
    scopes: [{ type: 'device', selector: { kind: 'ids', ids }, access }],
  })
  const off = thermostat(T, 'Hall thermostat', {
    statuses: { 'climate-control': climate({ mode: 'off' }) },
  })

  it('a person with view and command sees it and runs it', async () => {
    const w = world([off], scope(['view', 'create'], [T]))
    expect((await entriesOf(w)).map((e) => e.deviceId)).toEqual([T])
    expect(await run(w, T, 'climate.mode')).toEqual({ status: 'ok' })
    expect(w.calls).toHaveLength(1)
  })

  it('a person with view only sees it and may not run it', async () => {
    const w = world([off], scope(['view'], [T]))
    expect((await entriesOf(w)).map((e) => e.deviceId)).toEqual([T])
    expect(await run(w, T, 'climate.mode')).toEqual({ status: 'refused', reason: 'no-access' })
    expect(w.calls).toEqual([])
  })

  it('a person with no scope on it neither sees it nor runs it', async () => {
    const w = world([off], scope(['view', 'create'], [T + 1]))
    expect(await entriesOf(w)).toEqual([])
    expect(await run(w, T, 'climate.mode')).toEqual({ status: 'refused', reason: 'no-access' })
    expect(w.calls).toEqual([])
  })

  it('a person whose access names the switch cap keeps a thermostat that exposes its power as one', async () => {
    const bySwitch: LinkedSubject = {
      username: 'alice',
      isAdmin: false,
      scopes: [{ type: 'capability', target: 'switch', access: ['view', 'create'] }],
    }
    const withSwitch = thermostat(T, 'Hall thermostat', {
      caps: ['climate-control', 'switch'],
      statuses: { 'climate-control': climate({ mode: 'off' }), switch: { on: false } },
    })
    const kept = world([withSwitch], bySwitch)
    expect((await entriesOf(kept)).map((e) => e.deviceId)).toEqual([T])
    expect(await run(kept, T, 'climate.mode')).toEqual({ status: 'ok' })
    expect(kept.calls).toHaveLength(1)
    // Without the switch cap there was never an entry to keep.
    const never = world([off], bySwitch)
    expect(await entriesOf(never)).toEqual([])
    expect(await run(never, T, 'climate.mode')).toEqual({ status: 'refused', reason: 'no-access' })
    expect(never.calls).toEqual([])
  })

  it('a disabled or missing user sees and runs nothing', async () => {
    const w = world([off], null)
    await expect(w.provider.list({ deviceId: CAMERA, caller: CALLER })).rejects.toThrow()
    expect(await run(w, T, 'climate.mode')).toEqual({ status: 'refused', reason: 'no-access' })
    expect(w.calls).toEqual([])
  })
})

describe("the thermal of an entry is the tile's, and never moves the version", () => {
  /** The tile's `thermal` of the same device, through the hero model the tile is projected from. */
  const tileThermal = (device: Linked): TileThermal | undefined => {
    if (device.statuses === 'throws') throw new Error('the case needs readable statuses')
    const model = buildHeroModel({
      device: {
        id: device.id,
        type: device.type,
        role: null,
        name: device.name,
        online: device.online ?? true,
      },
      caps: device.caps,
      features: [],
      slices: device.statuses,
      now: 1,
      remoteCommands: 0,
      access: { canActuate: true },
    })
    return projectDeviceTile(model, {
      ref: { kind: 'device', deviceId: device.id },
      authority: device.id,
      at: 1,
      talk: false,
    }).thermal
  }

  const cases: readonly Linked[] = [
    thermostat(T, 'Hall thermostat'),
    thermostat(T, 'Hall thermostat', {
      statuses: { 'climate-control': climate({ mode: 'off', currentTemp: 17.26, target: 18.5 }) },
    }),
    thermostat(T, 'Hall thermostat', {
      statuses: {
        'climate-control': climate({
          mode: 'heat_cool',
          availableModes: ['off', 'heat_cool'],
          target: null,
          targetLow: 19.04,
          targetHigh: 24.46,
        }),
      },
    }),
    thermostat(T, 'Hall thermostat', { online: false }),
    {
      id: T,
      name: 'Boiler',
      type: 'water-heater',
      caps: ['water-heater'],
      statuses: { 'water-heater': water() },
    },
    // A heat pump binds the thermostat's cap and leads with its state: no temperatures on either.
    thermostat(T, 'Heat pump', { type: 'heat-pump' }),
  ]

  it.each(cases.map((d, i) => [`${i}: ${d.type}`, d] as const))('%s', async (_label, device) => {
    const entry = await entryOf(device)
    expect(entry.thermal).toEqual(tileThermal(device))
  })

  it('at least one case has temperatures and one has none', () => {
    const present = cases.filter((d) => tileThermal(d) !== undefined)
    expect(present.length).toBeGreaterThanOrEqual(3)
    expect(present.length).toBeLessThan(cases.length)
  })

  it('a temperature, a target or a mode that moves leaves the version where it was', async () => {
    const versionOf = async (slice: Record<string, unknown>, name = 'Hall thermostat') => {
      const answer = await world([
        thermostat(T, name, { statuses: { 'climate-control': slice } }),
      ]).provider.listFor({ deviceId: CAMERA, userId: 'u-alice' })
      if (answer.status !== 'ok') throw new Error('expected a list')
      return answer.version
    }
    const base = await versionOf(climate())
    expect(await versionOf(climate({ currentTemp: 23.1 }))).toBe(base)
    expect(await versionOf(climate({ target: 17 }))).toBe(base)
    expect(await versionOf(climate({ mode: 'off' }))).toBe(base)
    expect(await versionOf(climate({ mode: 'off', lastActiveMode: undefined }))).toBe(base)
    expect(await versionOf(climate({ mode: 'cool', lastActiveMode: 'cool' }))).toBe(base)
    // The structure still moves it: the same device under another name.
    expect(await versionOf(climate(), 'Landing thermostat')).not.toBe(base)
  })
})

describe('the golden example the phone is built against', () => {
  const devices: readonly Linked[] = [
    thermostat(61, 'Living room thermostat', {
      caps: ['climate-control', 'switch'],
      statuses: { 'climate-control': climate(), switch: { on: true } },
    }),
    thermostat(62, 'Bedroom thermostat', {
      statuses: {
        'climate-control': climate({
          mode: 'off',
          lastActiveMode: 'cool',
          currentTemp: 17.26,
          target: 18.5,
        }),
      },
    }),
    thermostat(63, 'Studio thermostat', {
      statuses: {
        'climate-control': climate({
          mode: 'heat_cool',
          availableModes: ['off', 'heat_cool', 'fan_only'],
          target: null,
          targetLow: 19,
          targetHigh: 24.5,
          currentTemp: 22.08,
          lastActiveMode: 'heat_cool',
        }),
      },
    }),
    thermostat(64, 'Attic thermostat', { online: false }),
  ]

  it('is what the hub answers for one heating, one off, one heat-and-cool and one offline', async () => {
    const answer = await world(devices).provider.listFor({ deviceId: CAMERA, userId: 'u-alice' })
    expect(answer).toEqual(golden)
  })

  it('is a valid answer of the capability', () => {
    expect(CameraControlsListForResultSchema.safeParse(golden).success).toBe(true)
  })
})
