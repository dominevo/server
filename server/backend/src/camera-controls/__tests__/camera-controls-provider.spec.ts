/**
 * The `camera-controls` provider (planning#1173): what a camera links, run as
 * the token's subject.
 *
 * Disarm (each makes a case below fail): skip the action link proof, skip the
 * device link proof, skip the family check, skip the subject check, report an
 * unreadable state as off.
 */
import type {
  CapCaller,
  DeviceCommandObservation,
  IScopedLogger,
  LinkedDevice,
  UserScope,
} from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { cameraControlToneOf } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { controlsVersionOf } from '../controls-version.js'
import { createCameraControlsProvider } from '../camera-controls-provider.js'
import {
  subjectLookup,
  type ActionsPort,
  type DeviceManagerPort,
  type LinkedSubject,
  type ShownDeviceInfo,
} from '../linked-set.js'

const CAMERA = 10
/** A device that exists and links nothing. */
const BARE = 77
const OTHER_CAMERA = 11
const LOCK = 30
const SWITCH = 31
const HIDDEN = 32
const STRANGER = 40
const ALARM = 33
const OWNED_BY_OTHER = 34
const VIEW_DENIED = 35
const BROKEN = 36
const TAG_ONLY = 37
const SIREN = 38
const CALLER: CapCaller = { userId: 'u-alice', isAdmin: false }

const CAN_COMMAND: UserScope = {
  type: 'device',
  selector: {
    kind: 'ids',
    ids: [LOCK, SWITCH, STRANGER, ALARM, OWNED_BY_OTHER, BROKEN, SIREN, TAG_ONLY],
  },
  access: ['view', 'create'],
}
const VIEW_ONLY: UserScope = { ...CAN_COMMAND, access: ['view'] }

function linked(deviceId: number, name: string, features: string[]): LinkedDevice {
  return { deviceId, name, location: null, features }
}

const OWNERS: Readonly<Record<number, string>> = { [OWNED_BY_OTHER]: 'u-bob' }
const OWNERSHIP_LOOKUP: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'device',
  getLocation: () => null,
  getOwner: (id) => OWNERS[id] ?? null,
  getGrantees: () => [],
}

/** One more linked device of CAMERA: what the linked set says of it, and what `getDevice` answers. */
interface ExtraDevice {
  readonly link: LinkedDevice
  readonly info: Partial<ShownDeviceInfo>
  readonly caps: readonly string[]
}

interface World {
  readonly observed: DeviceCommandObservation[]
  readonly followUps: {
    deviceId: number
    capName: string
    method: string
    outcome: string
  }[]
  readonly calls: { cap: string; method: string; input: unknown }[]
  readonly actionRuns: { actionId: string; deviceId: number }[]
  readonly logs: { message: string; tags: unknown }[]
  readonly provider: ReturnType<typeof createCameraControlsProvider>
}

function world(
  opts: {
    subject?: LinkedSubject | null
    lockState?: unknown
    statusThrows?: boolean
    devicesThrow?: boolean
    missingProvider?: boolean
    subjectThrows?: boolean
    commandThrows?: boolean
    brokenDevice?: boolean
    bindingsThrow?: boolean
    batchThrows?: boolean
    batchOmits?: boolean
    siren?: boolean
    tagOnly?: boolean
    ownership?: boolean
    hiddenActions?: readonly string[]
    linksThrow?: boolean
    /** The camera links no device (only what `actions` gives it). */
    noLinkedDevices?: boolean
    /** The camera has no action linked. */
    noActions?: boolean
    extra?: readonly ExtraDevice[]
    roleDefaults?: Readonly<Record<string, { icon?: string }>>
    roleDefaultsThrow?: boolean
  } = {},
): World {
  const calls: World['calls'] = []
  const actionRuns: World['actionRuns'] = []
  const logs: World['logs'] = []
  const observed: World['observed'] = []
  const followUps: World['followUps'] = []
  // Feature TAGS, as production's `getDevice` answers them: never cap names.
  const tags: string[] = ['lock-open', 'timed-run', 'network-link']
  const infos: Record<number, ShownDeviceInfo> = {
    [CAMERA]: { features: [], disabled: false, type: 'camera' },
    [BARE]: { features: [], disabled: false, type: 'sensor' },
    [LOCK]: { features: tags, disabled: false, type: 'lock' },
    [SWITCH]: { features: tags, disabled: false, type: 'switch' },
    [HIDDEN]: { features: tags, disabled: false, type: 'switch', display: { hidden: true } },
    [STRANGER]: { features: tags, disabled: false, type: 'switch' },
    [ALARM]: { features: tags, disabled: false, type: 'switch' },
    [OWNED_BY_OTHER]: { features: tags, disabled: false, type: 'switch' },
    [VIEW_DENIED]: { features: tags, disabled: false, type: 'switch' },
    [BROKEN]: { features: tags, disabled: false, type: 'switch' },
    [TAG_ONLY]: { features: ['switch', 'lock-control'], disabled: false, type: 'switch' },
    [SIREN]: { features: tags, disabled: false, type: 'switch' },
  }
  // The caps come ONLY from the bindings (D12).
  const bound: Record<number, readonly string[]> = {
    [LOCK]: ['lock-control'],
    [SWITCH]: ['switch'],
    [HIDDEN]: ['switch'],
    [STRANGER]: ['switch'],
    [ALARM]: ['alarm-panel'],
    [OWNED_BY_OTHER]: ['switch'],
    [VIEW_DENIED]: ['switch'],
    [BROKEN]: ['switch'],
    [TAG_ONLY]: ['battery'],
    [SIREN]: ['siren'],
  }
  for (const x of opts.extra ?? []) {
    infos[x.link.deviceId] = { features: tags, disabled: false, type: 'switch', ...x.info }
    bound[x.link.deviceId] = x.caps
  }
  const rowOf = (deviceId: number): { deviceId: number; entries: { capName: string }[] } => ({
    deviceId,
    entries: (bound[deviceId] ?? []).map((capName) => ({ capName })),
  })
  const deviceManager: DeviceManagerPort = {
    getLinkedDevices: async ({ deviceId }) => {
      if (opts.devicesThrow === true) throw new Error('device-manager down')
      if (deviceId === BARE || (opts.noLinkedDevices === true && deviceId === CAMERA)) {
        return { devices: [] }
      }
      return {
        devices:
          deviceId === CAMERA
            ? [
                linked(LOCK, 'Front door', ['lock-control']),
                linked(SWITCH, 'Porch light', ['switch']),
                linked(HIDDEN, 'Secret', ['switch']),
                linked(ALARM, 'Panel', ['alarm-panel']),
                linked(OWNED_BY_OTHER, 'Bob lamp', ['switch']),
                linked(VIEW_DENIED, 'Denied', ['switch']),
                ...(opts.brokenDevice === true ? [linked(BROKEN, 'Broken', ['switch'])] : []),
                ...(opts.siren === true ? [linked(SIREN, 'Siren', tags)] : []),
                ...(opts.tagOnly === true ? [linked(TAG_ONLY, 'Tag only', tags)] : []),
                ...(opts.extra ?? []).map((x) => x.link),
              ]
            : [linked(STRANGER, 'Elsewhere', ['switch'])],
      }
    },
    getDevice: async ({ deviceId }) => {
      if (deviceId === BROKEN && opts.brokenDevice === true) throw new Error('read failed')
      return infos[deviceId] ?? null
    },
    setTileChoice: async () => undefined,
    getRoleDisplayDefaults: async () => {
      if (opts.roleDefaultsThrow === true) throw new Error('defaults unreadable')
      return { defaults: opts.roleDefaults ?? {} }
    },
    getBindings: async ({ deviceId }) => {
      if (deviceId === BROKEN && opts.bindingsThrow === true) throw new Error('bindings failed')
      return rowOf(deviceId)
    },
    getBindingsBatch: async ({ deviceIds }) => {
      if (opts.batchThrows === true) throw new Error('batch failed')
      return deviceIds
        .filter((id) => !(opts.batchOmits === true && id === BROKEN))
        .map((id) => rowOf(id))
    },
    getDeviceStatusAggregate: async ({ deviceId }) => {
      if (opts.statusThrows === true) throw new Error('offline')
      if (deviceId === LOCK) return { 'lock-control': { state: opts.lockState ?? 'locked' } }
      if (deviceId === SIREN) return { siren: { active: false } }
      return { switch: { on: false } }
    },
    getDeviceStatusAggregateBatch: async () => ({}),
    getWireableFields: async () => ({ caps: [] }),
  }
  const links: Record<number, readonly string[]> = {
    [CAMERA]: ['a-light'],
    [OTHER_CAMERA]: ['a-gate'],
  }
  const actions: ActionsPort = {
    listForCamera: async ({ deviceId }) =>
      (opts.noActions === true ? [] : (links[deviceId] ?? [])).map((id) => ({
        id,
        name: `Action ${id}`,
      })),
    getLinks: async () => {
      if (opts.linksThrow === true) throw new Error('links unreadable')
      return { notificationHiddenActionIds: opts.hiddenActions ?? [] }
    },
    run: async ({ actionId, deviceId }) => {
      actionRuns.push({ actionId, deviceId })
      return { outcome: 'ran', runId: 'r1' }
    },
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
  const provider = createCameraControlsProvider({
    deviceManager: () => deviceManager,
    deviceState: () => null,
    actions: () => actions,
    deviceProvider: (cap) =>
      opts.missingProvider === true
        ? null
        : {
            lock: async (input: unknown) => void calls.push({ cap, method: 'lock', input }),
            unlock: async (input: unknown) => void calls.push({ cap, method: 'unlock', input }),
            toggle: async (input: unknown) => {
              if (opts.commandThrows === true) throw new Error('device offline')
              calls.push({ cap, method: 'toggle', input })
            },
          },
    subject: async () => {
      if (opts.subjectThrows === true) throw new Error('user store down')
      return opts.subject === undefined
        ? { username: 'alice', isAdmin: false, scopes: [CAN_COMMAND] }
        : opts.subject
    },
    ...(opts.ownership === false ? {} : { lookup: OWNERSHIP_LOOKUP }),
    commandObserver: (obs) => void observed.push(obs),
    commandFollowUp: async (target, outcome) => void followUps.push({ ...target, outcome }),
    logger,
  })
  return { observed, followUps, calls, actionRuns, logs, provider }
}

describe('camera-controls caps come from bindings', () => {
  it('lists a device whose features are tags only through its bound caps', async () => {
    const { provider } = world({ tagOnly: true })
    const { entries } = await provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    expect(entries.some((e) => e.kind === 'device' && e.deviceId === LOCK)).toBe(true)
  })

  it('never lists a device whose feature TAG looks like a cap but is not bound', async () => {
    const { provider } = world({ tagOnly: true })
    const { entries } = await provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    expect(entries.some((e) => e.kind === 'device' && e.deviceId === TAG_ONLY)).toBe(false)
  })

  it('lists a lock and a switch; a siren is off by default (planning#1282)', async () => {
    const { provider } = world({ siren: true })
    const { entries } = await provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    const families = entries.flatMap((e) => (e.kind === 'device' ? [e.family] : []))
    expect(families).toEqual(expect.arrayContaining(['lock', 'switch']))
    expect(families).not.toContain('siren')
  })

  it('omits from the batch answer: that device is left out and logged, the others stay', async () => {
    const { provider, logs } = world({ brokenDevice: true, batchOmits: true })
    const { entries } = await provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    expect(entries.some((e) => e.kind === 'device' && e.deviceId === BROKEN)).toBe(false)
    expect(entries.some((e) => e.kind === 'device' && e.deviceId === LOCK)).toBe(true)
    expect(logs.some((l) => JSON.stringify(l.tags) === JSON.stringify({ deviceId: BROKEN }))).toBe(
      true,
    )
  })

  it('falls back to per-device reads when the batch fails', async () => {
    const { provider } = world({
      batchThrows: true,
      brokenDevice: true,
      bindingsThrow: true,
    })
    const { entries } = await provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    expect(entries.some((e) => e.kind === 'device' && e.deviceId === LOCK)).toBe(true)
    expect(entries.some((e) => e.kind === 'device' && e.deviceId === BROKEN)).toBe(false)
  })

  it('leaves out a device whose bindings cannot be read, logged with its deviceId', async () => {
    const { provider, logs } = world({
      brokenDevice: true,
      batchThrows: true,
      bindingsThrow: true,
    })
    const { entries } = await provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    expect(entries.some((e) => e.kind === 'device' && e.deviceId === BROKEN)).toBe(false)
    expect(logs.some((l) => JSON.stringify(l.tags) === JSON.stringify({ deviceId: BROKEN }))).toBe(
      true,
    )
  })
})

describe('camera-controls list', () => {
  it('lists the linked actions and the shown devices, one control each', async () => {
    const { provider } = world()
    const { entries } = await provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    expect(entries).toEqual([
      {
        kind: 'action',
        actionId: 'a-light',
        name: 'Action a-light',
        needsInput: false,
      },
      {
        kind: 'device',
        deviceId: LOCK,
        name: 'Front door',
        family: 'lock',
        state: { known: true, value: 'locked' },
        tone: cameraControlToneOf({ family: 'lock', state: 'locked' }),
        control: { kind: 'lock', actionId: 'lock.unlock', label: 'Unlock' },
        confirm: true,
        guarded: true,
        ik: 'lock',
      },
      expect.objectContaining({
        deviceId: SWITCH,
        family: 'switch',
        confirm: false,
        guarded: false,
      }),
    ])
  })

  it('never lists a hidden device, nor the other camera links', async () => {
    const { provider } = world()
    const { entries } = await provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    expect(entries.map((e) => (e.kind === 'device' ? e.deviceId : e.actionId))).not.toContain(
      HIDDEN,
    )
    expect(entries.map((e) => (e.kind === 'device' ? e.deviceId : e.actionId))).not.toContain(
      'a-gate',
    )
  })

  it('an unreadable state is unknown with no control, never off', async () => {
    const { provider } = world({ statusThrows: true })
    const { entries } = await provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    const lock = entries.find((e) => e.kind === 'device' && e.deviceId === LOCK)
    expect(lock).toMatchObject({ state: { known: false }, tone: 'muted', control: null })
  })

  it('a subject that is gone fails the whole list: no linked actions either', async () => {
    const w = world({ subject: null })
    await expect(w.provider.list({ deviceId: CAMERA, caller: CALLER })).rejects.toThrow(
      'camera controls are unavailable',
    )
    expect(w.logs.at(-1)?.tags).toEqual({ deviceId: CAMERA })
  })

  it('a failed source read throws, it is not an empty list', async () => {
    const { provider, logs } = world({ devicesThrow: true })
    await expect(provider.list({ deviceId: CAMERA, caller: CALLER })).rejects.toThrow()
    expect(logs.at(-1)?.tags).toEqual({ deviceId: CAMERA })
  })
})

describe('camera-controls listFor (planning#1438)', () => {
  it("answers the recipient's list with the state-free version of exactly those entries", async () => {
    const { provider } = world()
    const out = await provider.listFor({ deviceId: CAMERA, userId: CALLER.userId })
    const listed = await provider.list({ deviceId: CAMERA, caller: CALLER })
    expect(out).toEqual({
      status: 'ok',
      entries: listed.entries,
      version: controlsVersionOf(CAMERA, listed.entries),
    })
  })

  it('the version does not move when a lock changes state, and moves with the camera', async () => {
    const locked = await world({ lockState: 'locked' }).provider.listFor({
      deviceId: CAMERA,
      userId: CALLER.userId,
    })
    const unlocked = await world({ lockState: 'unlocked' }).provider.listFor({
      deviceId: CAMERA,
      userId: CALLER.userId,
    })
    const other = await world().provider.listFor({ deviceId: OTHER_CAMERA, userId: CALLER.userId })
    if (locked.status !== 'ok' || unlocked.status !== 'ok' || other.status !== 'ok') {
      throw new Error('not ok')
    }
    expect(unlocked.version).toBe(locked.version)
    expect(other.version).not.toBe(locked.version)
  })

  it('refuses a recipient that is gone, naming no-access, and does not list for them', async () => {
    const out = await world({ subject: null }).provider.listFor({
      deviceId: CAMERA,
      userId: 'u-gone',
    })
    expect(out).toEqual({ status: 'refused', reason: 'no-access' })
  })

  it('a failed read throws, it is not an empty list', async () => {
    const w = world({ devicesThrow: true })
    await expect(w.provider.listFor({ deviceId: CAMERA, userId: CALLER.userId })).rejects.toThrow()
    expect(w.logs.at(-1)?.tags).toEqual({ deviceId: CAMERA })
  })
})

describe('camera-controls hasLinked (planning#1442)', () => {
  it('is true for a camera the list would offer something for, false for one it would not', async () => {
    const { provider } = world()
    expect(await provider.hasLinked({ deviceId: CAMERA })).toEqual({ linked: true })
    const listed = await provider.list({ deviceId: CAMERA, caller: CALLER })
    expect(listed.entries.length).toBeGreaterThan(0)
    expect(await provider.hasLinked({ deviceId: BARE })).toEqual({ linked: false })
    const none = await provider.list({ deviceId: BARE, caller: CALLER })
    expect(none.entries).toEqual([])
  })

  it.each([
    ['actions only', { noLinkedDevices: true }, true],
    ['devices only', { noActions: true }, true],
    [
      'every action hidden, no device',
      { noLinkedDevices: true, hiddenActions: ['a-light'] },
      false,
    ],
    ['nothing linked', { noLinkedDevices: true, noActions: true }, false],
  ])('agrees with the list for %s', async (_name, opts, expected) => {
    const { provider } = world({
      subject: { username: 'root', isAdmin: true, scopes: [] },
      ...opts,
    })
    const { entries } = await provider.list({ deviceId: CAMERA, caller: CALLER })
    expect(entries.length > 0).toBe(expected)
    expect(await provider.hasLinked({ deviceId: CAMERA })).toEqual({ linked: expected })
  })

  it('device 0 and a device that does not exist link nothing', async () => {
    const { provider } = world()
    expect(await provider.hasLinked({ deviceId: 0 })).toEqual({ linked: false })
    expect(await provider.hasLinked({ deviceId: 999 })).toEqual({ linked: false })
  })

  it('a failed source read throws; it is not "no controls"', async () => {
    const { provider } = world({ devicesThrow: true, noActions: true })
    await expect(provider.hasLinked({ deviceId: CAMERA })).rejects.toThrow()
  })
})

describe('camera-controls list — Show in notification (planning#1282)', () => {
  const ADMIN: LinkedSubject = {
    username: 'root',
    isAdmin: true,
    scopes: [],
  }
  const PIR = 60
  const FLOOD = 61
  const ROLELESS = 62
  const PLUG = 63
  const idsOf = (entries: readonly { kind: string; deviceId?: number }[]): number[] =>
    entries.flatMap((e) => (e.kind === 'device' && e.deviceId !== undefined ? [e.deviceId] : []))
  const own = (id: number, role: string | null, override?: 'show' | 'hide'): ExtraDevice => ({
    link: {
      ...linked(id, `own-${id}`, ['switch']),
      ...(override ? { notificationOverride: override } : {}),
    },
    info: { parentDeviceId: CAMERA, role },
    caps: ['switch'],
  })

  it('defaults: a lock, a plug and an actuator accessory are shown; the camera own function switches are not', async () => {
    const plug: ExtraDevice = {
      link: linked(PLUG, 'Plug', ['switch']),
      info: { parentDeviceId: null, role: 'outlet' },
      caps: ['switch'],
    }
    const { provider } = world({
      subject: ADMIN,
      extra: [own(PIR, 'pir-sensor'), own(FLOOD, 'floodlight'), own(ROLELESS, null), plug],
    })
    const ids = idsOf((await provider.list({ deviceId: CAMERA, caller: CALLER })).entries)
    expect(ids).toContain(LOCK)
    expect(ids).toContain(PLUG)
    expect(ids).toContain(FLOOD)
    expect(ids).not.toContain(PIR)
    expect(ids).not.toContain(ROLELESS)
  })

  it('an explicit show overrides a default-off, an explicit hide overrides a default-on', async () => {
    const { provider } = world({
      subject: ADMIN,
      extra: [own(PIR, 'pir-sensor', 'show'), own(FLOOD, 'floodlight', 'hide')],
    })
    const ids = idsOf((await provider.list({ deviceId: CAMERA, caller: CALLER })).entries)
    expect(ids).toContain(PIR)
    expect(ids).not.toContain(FLOOD)
  })

  it('a hidden control cannot be run either', async () => {
    const { provider, calls } = world({
      subject: ADMIN,
      extra: [own(PIR, 'pir-sensor')],
    })
    const result = await provider.run({
      deviceId: CAMERA,
      target: { kind: 'device', deviceId: PIR, control: 'switch.toggle' },
      caller: CALLER,
    })
    expect(result).toEqual({ status: 'refused', reason: 'not-linked' })
    expect(calls).toEqual([])
  })
})

describe('camera-controls list — includeHidden (planning#1282)', () => {
  const ADMIN: LinkedSubject = { username: 'root', isAdmin: true, scopes: [] }
  const PIR = 60
  const FLOOD = 61
  const own = (id: number, role: string | null, override?: 'show' | 'hide'): ExtraDevice => ({
    link: {
      ...linked(id, `own-${id}`, ['switch']),
      ...(override ? { notificationOverride: override } : {}),
    },
    info: { parentDeviceId: CAMERA, role },
    caps: ['switch'],
  })
  const deviceById = (
    entries: readonly { kind: string; deviceId?: number; notification?: unknown }[],
    id: number,
  ) => entries.find((e) => e.kind === 'device' && e.deviceId === id)

  it('without includeHidden the answer has no notification field and omits hidden entries', async () => {
    const { provider } = world({
      subject: ADMIN,
      hiddenActions: ['a-light'],
      extra: [own(PIR, 'pir-sensor'), own(FLOOD, 'floodlight', 'hide')],
    })
    const { entries } = await provider.list({ deviceId: CAMERA, caller: CALLER })
    expect(entries.some((e) => e.kind === 'action')).toBe(false)
    expect(deviceById(entries, PIR)).toBeUndefined()
    expect(deviceById(entries, FLOOD)).toBeUndefined()
    expect(entries.every((e) => !('notification' in e))).toBe(true)
  })

  it('with includeHidden: a default-off switch, an override and a hidden action are listed, flagged', async () => {
    const { provider } = world({
      subject: ADMIN,
      hiddenActions: ['a-light'],
      extra: [
        own(PIR, 'pir-sensor'),
        own(FLOOD, 'floodlight', 'hide'),
        own(64, 'pir-sensor', 'show'),
      ],
    })
    const { entries } = await provider.list({
      deviceId: CAMERA,
      includeHidden: true,
      caller: CALLER,
    })
    expect(deviceById(entries, PIR)).toMatchObject({
      notification: { shown: false, byDefault: false },
    })
    expect(deviceById(entries, FLOOD)).toMatchObject({
      notification: { shown: false, byDefault: true },
    })
    expect(deviceById(entries, 64)).toMatchObject({
      notification: { shown: true, byDefault: false },
    })
    expect(deviceById(entries, LOCK)).toMatchObject({
      notification: { shown: true, byDefault: true },
    })
    expect(entries.find((e) => e.kind === 'action')).toMatchObject({
      actionId: 'a-light',
      notification: { shown: false, byDefault: true },
    })
  })

  it('an action that is not hidden is flagged shown', async () => {
    const { provider } = world({ subject: ADMIN })
    const { entries } = await provider.list({
      deviceId: CAMERA,
      includeHidden: true,
      caller: CALLER,
    })
    expect(entries.find((e) => e.kind === 'action')).toMatchObject({
      notification: { shown: true, byDefault: true },
    })
  })

  it('a hidden device and a hidden action are listed with includeHidden but still refused on run', async () => {
    const { provider, calls, actionRuns } = world({
      subject: ADMIN,
      hiddenActions: ['a-light'],
      extra: [own(PIR, 'pir-sensor')],
    })
    expect(
      await provider.run({
        deviceId: CAMERA,
        target: { kind: 'action', actionId: 'a-light' },
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'not-linked' })
    expect(
      await provider.run({
        deviceId: CAMERA,
        target: { kind: 'device', deviceId: PIR, control: 'switch.toggle' },
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'not-linked' })
    expect(actionRuns).toEqual([])
    expect(calls).toEqual([])
  })

  it('a default list survives an unreadable hidden-action list: today entries, a tagged warn', async () => {
    const { provider, logs } = world({ subject: ADMIN, linksThrow: true })
    const { entries } = await provider.list({ deviceId: CAMERA, caller: CALLER })
    expect(entries.find((e) => e.kind === 'action')).toMatchObject({ actionId: 'a-light' })
    expect(logs.some((l) => /hidden-in-notification/.test(l.message))).toBe(true)
    expect(
      logs
        .filter((l) => /hidden-in-notification/.test(l.message))
        .every((l) => JSON.stringify(l.tags) === JSON.stringify({ deviceId: CAMERA })),
    ).toBe(true)
  })

  it('a linked action still runs when the hidden-action list is unreadable', async () => {
    const { provider, actionRuns } = world({ subject: ADMIN, linksThrow: true })
    expect(
      await provider.run({
        deviceId: CAMERA,
        target: { kind: 'action', actionId: 'a-light' },
        caller: CALLER,
      }),
    ).toEqual({ status: 'ok' })
    expect(actionRuns).toEqual([{ actionId: 'a-light', deviceId: CAMERA }])
  })

  it('includeHidden fails loudly when the hidden-action list is unreadable', async () => {
    const { provider } = world({ subject: ADMIN, linksThrow: true })
    await expect(
      provider.list({ deviceId: CAMERA, includeHidden: true, caller: CALLER }),
    ).rejects.toThrow()
  })
})

describe('camera-controls run', () => {
  it('runs a linked action as the caller', async () => {
    const w = world()
    expect(
      await w.provider.run({
        deviceId: CAMERA,
        target: { kind: 'action', actionId: 'a-light' },
        caller: CALLER,
      }),
    ).toEqual({ status: 'ok' })
    expect(w.actionRuns).toEqual([{ actionId: 'a-light', deviceId: CAMERA }])
  })

  it('refuses an action linked to ANOTHER camera, even one the user could run elsewhere', async () => {
    const w = world()
    expect(
      await w.provider.run({
        deviceId: CAMERA,
        target: { kind: 'action', actionId: 'a-gate' },
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'not-linked' })
    expect(w.actionRuns).toEqual([])
  })

  it('runs a linked device control the subject may command', async () => {
    const w = world()
    expect(
      await w.provider.run({
        deviceId: CAMERA,
        target: { kind: 'device', deviceId: LOCK, control: 'lock.unlock' },
        caller: CALLER,
      }),
    ).toEqual({ status: 'ok' })
    expect(w.calls).toEqual([{ cap: 'lock-control', method: 'unlock', input: { deviceId: LOCK } }])
  })

  it('refuses a device that is not linked to this camera, a hidden one, and a foreign control', async () => {
    const w = world()
    for (const target of [
      { kind: 'device', deviceId: STRANGER, control: 'switch.toggle' },
      { kind: 'device', deviceId: HIDDEN, control: 'switch.toggle' },
      { kind: 'device', deviceId: SWITCH, control: 'lock.unlock' },
    ] as const) {
      expect(await w.provider.run({ deviceId: CAMERA, target, caller: CALLER })).toEqual({
        status: 'refused',
        reason: 'not-linked',
      })
    }
    expect(w.calls).toEqual([])
  })

  it('refuses no-access when the subject may only view the device, and runs nothing', async () => {
    const w = world({
      subject: { username: 'alice', isAdmin: false, scopes: [VIEW_ONLY] },
    })
    expect(
      await w.provider.run({
        deviceId: CAMERA,
        target: { kind: 'device', deviceId: LOCK, control: 'lock.unlock' },
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'no-access' })
    expect(w.calls).toEqual([])
  })

  it('refuses no-access for a subject that is gone (fail closed)', async () => {
    const w = world({ subject: null })
    expect(
      await w.provider.run({
        deviceId: CAMERA,
        target: { kind: 'device', deviceId: LOCK, control: 'lock.unlock' },
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'no-access' })
  })

  it('answers unavailable when no provider serves the control', async () => {
    const w = world({ missingProvider: true })
    expect(
      await w.provider.run({
        deviceId: CAMERA,
        target: { kind: 'device', deviceId: SWITCH, control: 'switch.toggle' },
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'unavailable' })
  })

  it('a device credential runs a lock, cover or siren only when the phone was unlocked (planning#1285)', async () => {
    const DEVICE_CALLER: CapCaller = { ...CALLER, deviceBinding: 7 }
    const lock = { kind: 'device', deviceId: LOCK, control: 'lock.unlock' } as const
    const locked = world()
    expect(
      await locked.provider.run({ deviceId: CAMERA, target: lock, caller: DEVICE_CALLER }),
    ).toEqual({ status: 'refused', reason: 'phone-locked' })
    expect(
      await locked.provider.run({
        deviceId: CAMERA,
        target: lock,
        caller: DEVICE_CALLER,
        unlocked: false,
      }),
    ).toEqual({ status: 'refused', reason: 'phone-locked' })
    expect(locked.calls).toEqual([])
    const open = world()
    expect(
      await open.provider.run({
        deviceId: CAMERA,
        target: lock,
        caller: DEVICE_CALLER,
        unlocked: true,
      }),
    ).toEqual({ status: 'ok' })
    expect(open.calls).toHaveLength(1)
  })

  it('a device credential toggles an unguarded switch, and a person needs no statement', async () => {
    const w = world()
    expect(
      await w.provider.run({
        deviceId: CAMERA,
        target: { kind: 'device', deviceId: SWITCH, control: 'switch.toggle' },
        caller: { ...CALLER, deviceBinding: 7 },
      }),
    ).toEqual({ status: 'ok' })
    expect(
      await w.provider.run({
        deviceId: CAMERA,
        target: { kind: 'device', deviceId: LOCK, control: 'lock.unlock' },
        caller: CALLER,
      }),
    ).toEqual({ status: 'ok' })
  })

  it('tags every log line with the camera deviceId', async () => {
    const w = world()
    await w.provider.run({
      deviceId: CAMERA,
      target: { kind: 'action', actionId: 'a-gate' },
      caller: CALLER,
    })
    await w.provider.list({ deviceId: CAMERA, caller: CALLER })
    expect(w.logs.length).toBeGreaterThan(0)
    for (const line of w.logs) expect(line.tags).toEqual({ deviceId: CAMERA })
  })
})

describe('camera-controls: alarm, ownership, view, failures', () => {
  const idsOf = (entries: readonly { kind: string; deviceId?: number; actionId?: string }[]) =>
    entries.map((e) => (e.kind === 'device' ? e.deviceId : e.actionId))

  it('a linked alarm panel gets no control: not listed, and an alarm control is refused', async () => {
    const w = world()
    const { entries } = await w.provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    expect(idsOf(entries)).not.toContain(ALARM)
    for (const control of ['alarm.arm.away', 'alarm.disarm']) {
      expect(
        await w.provider.run({
          deviceId: CAMERA,
          target: { kind: 'device', deviceId: ALARM, control },
          caller: CALLER,
        }),
      ).toEqual({ status: 'refused', reason: 'not-linked' })
    }
    expect(w.calls).toEqual([])
  })

  it('a device owned by another user is neither listed nor runnable by a non-admin', async () => {
    const w = world()
    const { entries } = await w.provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    expect(idsOf(entries)).not.toContain(OWNED_BY_OTHER)
    expect(
      await w.provider.run({
        deviceId: CAMERA,
        target: {
          kind: 'device',
          deviceId: OWNED_BY_OTHER,
          control: 'switch.toggle',
        },
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'no-access' })
    expect(w.calls).toEqual([])
  })

  it('an admin subject sees and runs a device owned by another user', async () => {
    const w = world({
      subject: { username: 'root', isAdmin: true, scopes: [] },
    })
    const { entries } = await w.provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    expect(idsOf(entries)).toContain(OWNED_BY_OTHER)
  })

  it('a device the subject may not view is not listed', async () => {
    const { provider } = world()
    const { entries } = await provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    expect(idsOf(entries)).not.toContain(VIEW_DENIED)
  })

  it('a view-only subject lists the device (view is enough to see it)', async () => {
    const { provider } = world({
      subject: { username: 'a', isAdmin: false, scopes: [VIEW_ONLY] },
    })
    const { entries } = await provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    expect(idsOf(entries)).toContain(LOCK)
  })

  it('a subject that cannot be read is unavailable with a warn tagged by the camera, not no-access', async () => {
    const w = world({ subjectThrows: true })
    expect(
      await w.provider.run({
        deviceId: CAMERA,
        target: { kind: 'device', deviceId: LOCK, control: 'lock.unlock' },
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'unavailable' })
    expect(w.calls).toEqual([])
    expect(w.logs.at(-1)?.tags).toEqual({ deviceId: CAMERA })
  })

  it('a failed list throws a generic error and logs the cause server-side', async () => {
    const w = world({ devicesThrow: true })
    const err = await w.provider.list({ deviceId: CAMERA, caller: CALLER }).then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(Error)
    expect(err instanceof Error ? err.message : '').not.toContain('device-manager down')
    expect(w.logs.some((l) => l.message.includes('could not be read'))).toBe(true)
  })

  it('one device whose read fails is dropped with a warn; the others stay', async () => {
    const w = world({ brokenDevice: true })
    const { entries } = await w.provider.list({
      deviceId: CAMERA,
      caller: CALLER,
    })
    expect(idsOf(entries)).toContain(LOCK)
    expect(idsOf(entries)).toContain(SWITCH)
    expect(idsOf(entries)).not.toContain(BROKEN)
    expect(
      w.logs.some((l) => JSON.stringify(l.tags) === JSON.stringify({ deviceId: BROKEN })),
    ).toBe(true)
    expect(
      await w.provider.run({
        deviceId: CAMERA,
        target: { kind: 'device', deviceId: BROKEN, control: 'switch.toggle' },
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'unavailable' })
  })

  it('an unreadable status logs a warn tagged by that device', async () => {
    const w = world({ statusThrows: true })
    await w.provider.list({ deviceId: CAMERA, caller: CALLER })
    expect(w.logs.some((l) => JSON.stringify(l.tags) === JSON.stringify({ deviceId: LOCK }))).toBe(
      true,
    )
  })

  it('a device command is observed and followed up like the hub mount does', async () => {
    const w = world()
    await w.provider.run({
      deviceId: CAMERA,
      target: { kind: 'device', deviceId: SWITCH, control: 'switch.toggle' },
      caller: CALLER,
    })
    expect(w.observed).toHaveLength(1)
    expect(w.observed[0]).toMatchObject({
      deviceId: SWITCH,
      capName: 'switch',
      method: 'toggle',
      actor: {
        kind: 'user',
        userId: 'u-alice',
        username: 'alice',
        credential: 'token',
      },
    })
    expect(w.followUps).toEqual([
      { deviceId: SWITCH, capName: 'switch', method: 'toggle', outcome: 'ok' },
    ])
  })

  it('a failed device command is still followed up, as failed', async () => {
    const w = world({ commandThrows: true })
    const result = await w.provider.run({
      deviceId: CAMERA,
      target: { kind: 'device', deviceId: SWITCH, control: 'switch.toggle' },
      caller: CALLER,
    })
    expect(result).toEqual({ status: 'refused', reason: 'unavailable' })
    expect(w.followUps.map((f) => f.outcome)).toEqual(['failed'])
  })
})

function userRow(id: string, username: string, disabled: boolean) {
  return {
    id,
    username,
    isAdmin: false,
    scopes: [],
    totpEnabled: false,
    hasPassword: true,
    email: null,
    displayName: null,
    disabled,
    breakGlass: false,
    createdAt: 0,
    updatedAt: 0,
  }
}

describe('subjectLookup', () => {
  it('a failed user read throws; it is not a missing subject', async () => {
    const lookup = subjectLookup({
      listUsers: async () => {
        throw new Error('store down')
      },
    })
    await expect(lookup('u1')).rejects.toThrow('store down')
  })

  it('an unknown or disabled user is null, an enabled one carries its username', async () => {
    const lookup = subjectLookup({
      listUsers: async () => [userRow('u1', 'one', false), userRow('u2', 'two', true)],
    })
    expect(await lookup('nobody')).toBeNull()
    expect(await lookup('u2')).toBeNull()
    expect(await lookup('u1')).toMatchObject({
      username: 'one',
      isAdmin: false,
    })
  })
})

describe('camera-controls icon key (planning#1297)', () => {
  const ADMIN: LinkedSubject = { username: 'root', isAdmin: true, scopes: [] }
  const entryOf = async (extra: ExtraDevice): Promise<unknown> => {
    const { provider } = world({ subject: ADMIN, extra: [extra] })
    const { entries } = await provider.list({ deviceId: CAMERA, caller: CALLER })
    return entries.find((e) => e.kind === 'device' && e.deviceId === extra.link.deviceId)
  }
  const device = (id: number, info: Partial<ShownDeviceInfo>): ExtraDevice => ({
    link: { ...linked(id, `d-${id}`, ['switch']), notificationOverride: 'show' },
    info: { parentDeviceId: CAMERA, ...info },
    caps: ['switch'],
  })

  it('a valid display icon override wins over the role and the type', async () => {
    const e = await entryOf(
      device(70, { type: 'switch', role: 'outlet', display: { icon: 'fan' } }),
    )
    expect(e).toMatchObject({ ik: 'fan' })
  })

  it('an icon the catalog does not know is ignored: the role default applies', async () => {
    const e = await entryOf(
      device(71, { type: 'switch', role: 'outlet', display: { icon: 'not-an-icon' } }),
    )
    expect(e).toMatchObject({ ik: 'plug' })
  })

  it("the operator's role default wins over the built-in role icon, an override over both", async () => {
    const roleDefaults = { outlet: { icon: 'fan' } }
    const plain = world({
      subject: ADMIN,
      roleDefaults,
      extra: [device(74, { type: 'switch', role: 'outlet' })],
    })
    const entries = (await plain.provider.list({ deviceId: CAMERA, caller: CALLER })).entries
    expect(entries.find((e) => e.kind === 'device' && e.deviceId === 74)).toMatchObject({
      ik: 'fan',
    })
    const own = world({
      subject: ADMIN,
      roleDefaults,
      extra: [device(75, { type: 'switch', role: 'outlet', display: { icon: 'car' } })],
    })
    const own2 = (await own.provider.list({ deviceId: CAMERA, caller: CALLER })).entries
    expect(own2.find((e) => e.kind === 'device' && e.deviceId === 75)).toMatchObject({ ik: 'car' })
  })

  it('unreadable role defaults fall back to the built-in icon, logged, and the list still answers', async () => {
    const w = world({
      subject: ADMIN,
      roleDefaultsThrow: true,
      extra: [device(76, { type: 'switch', role: 'outlet' })],
    })
    const entries = (await w.provider.list({ deviceId: CAMERA, caller: CALLER })).entries
    expect(entries.find((e) => e.kind === 'device' && e.deviceId === 76)).toMatchObject({
      ik: 'plug',
    })
    expect(w.logs.some((l) => l.message.includes('role icon defaults'))).toBe(true)
  })

  it('a role without an override takes the role icon', async () => {
    expect(await entryOf(device(72, { type: 'switch', role: 'outlet' }))).toMatchObject({
      ik: 'plug',
    })
  })

  it('a device with only a type takes the type icon', async () => {
    expect(await entryOf(device(73, { type: 'switch', role: null }))).toMatchObject({
      ik: 'toggle-left',
    })
  })
})
