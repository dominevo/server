/**
 * The `camera-controls` provider (planning#1173): what a camera links, run as
 * the token's subject.
 *
 * Disarm (each makes a case below fail): skip the action link proof, skip the
 * device link proof, skip the family check, skip the subject check, report an
 * unreadable state as off.
 */
import type { CapCaller, IScopedLogger, LinkedDevice, UserScope } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  createCameraControlsProvider,
  type ActionsPort,
  type CameraControlSubject,
  type DeviceManagerPort,
  type ShownDeviceInfo,
} from '../camera-controls-provider.js'

const CAMERA = 10
const OTHER_CAMERA = 11
const LOCK = 30
const SWITCH = 31
const HIDDEN = 32
const STRANGER = 40
const CALLER: CapCaller = { userId: 'u-alice', isAdmin: false }

const CAN_COMMAND: UserScope = {
  type: 'device',
  selector: { kind: 'ids', ids: [LOCK, SWITCH, STRANGER] },
  access: ['view', 'create'],
}
const VIEW_ONLY: UserScope = { ...CAN_COMMAND, access: ['view'] }

function linked(deviceId: number, name: string, features: string[]): LinkedDevice {
  return { deviceId, name, location: null, features }
}

interface World {
  readonly calls: { cap: string; method: string; input: unknown }[]
  readonly actionRuns: { actionId: string; deviceId: number }[]
  readonly logs: { message: string; tags: unknown }[]
  readonly provider: ReturnType<typeof createCameraControlsProvider>
}

function world(
  opts: {
    subject?: CameraControlSubject | null
    lockState?: unknown
    statusThrows?: boolean
    devicesThrow?: boolean
    missingProvider?: boolean
  } = {},
): World {
  const calls: World['calls'] = []
  const actionRuns: World['actionRuns'] = []
  const logs: World['logs'] = []
  const infos: Record<number, ShownDeviceInfo> = {
    [LOCK]: { features: ['lock-control'], disabled: false },
    [SWITCH]: { features: ['switch'], disabled: false },
    [HIDDEN]: { features: ['switch'], disabled: false, display: { hidden: true } },
    [STRANGER]: { features: ['switch'], disabled: false },
  }
  const deviceManager: DeviceManagerPort = {
    getLinkedDevices: async ({ deviceId }) => {
      if (opts.devicesThrow === true) throw new Error('device-manager down')
      return {
        devices:
          deviceId === CAMERA
            ? [
                linked(LOCK, 'Front door', ['lock-control']),
                linked(SWITCH, 'Porch light', ['switch']),
                linked(HIDDEN, 'Secret', ['switch']),
              ]
            : [linked(STRANGER, 'Elsewhere', ['switch'])],
      }
    },
    getDevice: async ({ deviceId }) => infos[deviceId] ?? null,
    getDeviceStatusAggregate: async ({ deviceId }) => {
      if (opts.statusThrows === true) throw new Error('offline')
      if (deviceId === LOCK) return { 'lock-control': { state: opts.lockState ?? 'locked' } }
      return { switch: { on: false } }
    },
  }
  const links: Record<number, readonly string[]> = {
    [CAMERA]: ['a-light'],
    [OTHER_CAMERA]: ['a-gate'],
  }
  const actions: ActionsPort = {
    listForCamera: async ({ deviceId }) =>
      (links[deviceId] ?? []).map((id) => ({ id, name: `Action ${id}` })),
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
    actions: () => actions,
    deviceProvider: (cap) =>
      opts.missingProvider === true
        ? null
        : {
            lock: async (input: unknown) => void calls.push({ cap, method: 'lock', input }),
            unlock: async (input: unknown) => void calls.push({ cap, method: 'unlock', input }),
            toggle: async (input: unknown) => void calls.push({ cap, method: 'toggle', input }),
          },
    subject: async () =>
      opts.subject === undefined ? { isAdmin: false, scopes: [CAN_COMMAND] } : opts.subject,
    logger,
  })
  return { calls, actionRuns, logs, provider }
}

describe('camera-controls list', () => {
  it('lists the linked actions and the shown devices, one control each', async () => {
    const { provider } = world()
    const { entries } = await provider.list({ deviceId: CAMERA, caller: CALLER })
    expect(entries).toEqual([
      { kind: 'action', actionId: 'a-light', name: 'Action a-light', needsInput: false },
      {
        kind: 'device',
        deviceId: LOCK,
        name: 'Front door',
        family: 'lock',
        state: { known: true, value: 'locked' },
        control: { kind: 'lock', actionId: 'lock.unlock', label: 'Unlock' },
        confirm: true,
      },
      expect.objectContaining({ deviceId: SWITCH, family: 'switch', confirm: false }),
    ])
  })

  it('never lists a hidden device, nor the other camera links', async () => {
    const { provider } = world()
    const { entries } = await provider.list({ deviceId: CAMERA, caller: CALLER })
    expect(entries.map((e) => (e.kind === 'device' ? e.deviceId : e.actionId))).not.toContain(
      HIDDEN,
    )
    expect(entries.map((e) => (e.kind === 'device' ? e.deviceId : e.actionId))).not.toContain(
      'a-gate',
    )
  })

  it('an unreadable state is unknown with no control, never off', async () => {
    const { provider } = world({ statusThrows: true })
    const { entries } = await provider.list({ deviceId: CAMERA, caller: CALLER })
    const lock = entries.find((e) => e.kind === 'device' && e.deviceId === LOCK)
    expect(lock).toMatchObject({ state: { known: false }, control: null })
  })

  it('a failed source read throws, it is not an empty list', async () => {
    const { provider, logs } = world({ devicesThrow: true })
    await expect(provider.list({ deviceId: CAMERA, caller: CALLER })).rejects.toThrow()
    expect(logs.at(-1)?.tags).toEqual({ deviceId: CAMERA })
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
    const w = world({ subject: { isAdmin: false, scopes: [VIEW_ONLY] } })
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
