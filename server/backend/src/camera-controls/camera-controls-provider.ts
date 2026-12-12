/**
 * The hub provider of `camera-controls` (planning#1173).
 *
 * Authority, in the order it is applied on every call:
 *   1. the scope gate (`share-view-access.ts`) proved the token carries
 *      `control` and that `input.deviceId` is one of its cameras;
 *   2. THIS file proves the target is linked to that camera — an action through
 *      the camera's action links (D954), a device through the camera's linked
 *      devices minus the hidden and disabled ones — and that the control named
 *      is one the device's family offers;
 *   3. it runs as the token's SUBJECT: an action through `actions.run` with that
 *      user as the caller (which checks the link again), a device command only
 *      when the subject user may run the vocabulary method on that device.
 *
 * A refusal is one of three typed words and always a log line tagged with the
 * camera's `deviceId`. A read that fails is `unavailable`, never "nothing
 * linked" (D315).
 */
import {
  ActionError,
  kebabToCamel,
  normalizeTokenScopes,
  type CameraControlDeviceEntry,
  type CameraControlEntry,
  type CameraControlRefusal,
  type CameraControlsListResult,
  type CameraControlsRunResult,
  type CapCaller,
  type ICameraControlsProvider,
  type IScopedLogger,
  type IUserManagementProvider,
  type LinkedDevice,
  type UserScope,
} from '@dominevo/types'
import { checkScopeAccess, type DeviceScopeLookup } from '@dominevo/server/system'
import { QUICK_CONTROL_CAPS, quickControlOf, runnableControl } from './quick-control.js'

/** The slice of a device-scope cap provider a command is called through. */
export type DeviceCommandTarget = Readonly<Record<string, unknown>>

/** The subject of a pass, read fresh: admin bit and the rows that decide a command. */
export interface CameraControlSubject {
  readonly isAdmin: boolean
  readonly scopes: readonly UserScope[]
}

/** What the provider reads of a linked device. The real `device-manager` answers a superset. */
export interface ShownDeviceInfo {
  readonly features: readonly string[]
  readonly disabled: boolean
  readonly display?: { readonly hidden?: boolean } | undefined
}

/** The slice of `device-manager` this provider calls. */
export interface DeviceManagerPort {
  getLinkedDevices(input: {
    deviceId: number
  }): Promise<{ readonly devices: readonly LinkedDevice[] }>
  getDevice(input: { deviceId: number }): Promise<ShownDeviceInfo | null>
  getDeviceStatusAggregate(input: {
    deviceId: number
    caps: string[]
  }): Promise<Readonly<Record<string, unknown>>>
}

/** What the provider reads of a camera's linked action. */
export interface LinkedActionInfo {
  readonly id: string
  readonly name: string
  readonly variables?: readonly unknown[] | undefined
}

/** The slice of `actions` this provider calls. */
export interface ActionsPort {
  listForCamera(input: { deviceId: number }): Promise<readonly LinkedActionInfo[]>
  run(input: { actionId: string; deviceId: number; caller: CapCaller }): Promise<{
    readonly outcome: string
    readonly runId: string
    readonly message?: string | undefined
  }>
}

export interface CameraControlsDeps {
  /** Resolved per call: the provider may register after this one. `null` = not there (a refusal, never an empty list). */
  readonly deviceManager: () => DeviceManagerPort | null
  readonly actions: () => ActionsPort | null
  /** The provider serving `cap` on `deviceId` (D13), or `null`. */
  readonly deviceProvider: (cap: string, deviceId: number) => DeviceCommandTarget | null
  /** The subject user now, or `null` when it is not an enabled user (fail closed). */
  readonly subject: (userId: string) => Promise<CameraControlSubject | null>
  readonly lookup?: DeviceScopeLookup
  readonly logger: IScopedLogger
}

/** The user rows the subject lookup reads. */
export function subjectLookup(
  users: Pick<IUserManagementProvider, 'listUsers'>,
): (userId: string) => Promise<CameraControlSubject | null> {
  return async (userId) => {
    if (userId === '') return null
    try {
      const user = (await users.listUsers()).find((u) => u.id === userId)
      if (user === undefined || user.disabled === true) return null
      return {
        isAdmin: user.isAdmin,
        scopes: normalizeTokenScopes(user.scopes),
      }
    } catch {
      return null
    }
  }
}

/** A linked device that is shown: not disabled, not hidden by the operator. */
interface ShownDevice {
  readonly linked: LinkedDevice
  readonly features: readonly string[]
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The typed code a flattened or live `ActionError` carries, when it has one. */
function actionErrorCode(err: unknown): string | null {
  if (err instanceof ActionError) return err.code
  const match = /^\[([a-z-]+)\]/.exec(errorText(err))
  return match?.[1] ?? null
}

export function createCameraControlsProvider(deps: CameraControlsDeps): ICameraControlsProvider {
  const deviceManager = (): DeviceManagerPort => {
    const port = deps.deviceManager()
    if (port === null) throw new Error('device-manager is not available')
    return port
  }
  const actions = (): ActionsPort => {
    const port = deps.actions()
    if (port === null) throw new Error('actions is not available')
    return port
  }
  const log = (
    level: 'info' | 'warn',
    cameraId: number,
    message: string,
    meta: Readonly<Record<string, unknown>>,
  ): void => {
    deps.logger[level](message, { tags: { deviceId: cameraId }, meta })
  }

  /** The camera's shown linked devices; throws when the set cannot be read. */
  const shownDevices = async (cameraId: number): Promise<readonly ShownDevice[]> => {
    const { devices } = await deviceManager().getLinkedDevices({
      deviceId: cameraId,
    })
    const shown: ShownDevice[] = []
    for (const linked of devices) {
      if (linked.deviceId === cameraId) continue
      const info = await deviceManager().getDevice({
        deviceId: linked.deviceId,
      })
      if (info === null || info.disabled || info.display?.hidden === true) continue
      shown.push({ linked, features: info.features })
    }
    return shown
  }

  const deviceEntry = async (device: ShownDevice): Promise<CameraControlDeviceEntry | null> => {
    const caps = QUICK_CONTROL_CAPS.filter((cap) => device.features.includes(cap))
    if (caps.length === 0) return null
    let statuses: Readonly<Record<string, unknown>> = {}
    try {
      statuses = await deviceManager().getDeviceStatusAggregate({
        deviceId: device.linked.deviceId,
        caps,
      })
    } catch {
      // An unreadable state is unknown, not off; the entry stays and carries no direction.
    }
    const view = quickControlOf(device.features, (cap) => statuses[cap])
    if (view === null) return null
    return {
      kind: 'device',
      deviceId: device.linked.deviceId,
      name: device.linked.name,
      family: view.family,
      state: view.state,
      control: view.control,
      confirm: view.confirm,
    }
  }

  const list = async (input: {
    deviceId: number
    caller: CapCaller
  }): Promise<CameraControlsListResult> => {
    const cameraId = input.deviceId
    let linkedActions: readonly LinkedActionInfo[]
    let shown: readonly ShownDevice[]
    try {
      linkedActions = await actions().listForCamera({ deviceId: cameraId })
      shown = await shownDevices(cameraId)
    } catch (err) {
      log('warn', cameraId, 'camera controls list failed — a source could not be read', {
        userId: input.caller.userId,
        error: errorText(err),
      })
      throw err instanceof Error ? err : new Error(errorText(err))
    }
    const entries: CameraControlEntry[] = linkedActions.map((action) => ({
      kind: 'action',
      actionId: action.id,
      name: action.name,
      needsInput: (action.variables ?? []).length > 0,
    }))
    const devices = await Promise.all(shown.map(deviceEntry))
    for (const device of devices) if (device !== null) entries.push(device)
    log('info', cameraId, 'camera controls listed', {
      userId: input.caller.userId,
      actions: linkedActions.length,
      devices: devices.filter((d) => d !== null).length,
    })
    return { entries }
  }

  const refuse = (
    cameraId: number,
    reason: CameraControlRefusal,
    why: string,
    meta: Readonly<Record<string, unknown>>,
  ): CameraControlsRunResult => {
    log('info', cameraId, `camera control refused — ${why}`, {
      reason,
      ...meta,
    })
    return { status: 'refused', reason }
  }

  const runAction = async (
    cameraId: number,
    actionId: string,
    caller: CapCaller,
  ): Promise<CameraControlsRunResult> => {
    let linked: boolean
    try {
      linked = (await actions().listForCamera({ deviceId: cameraId })).some(
        (a) => a.id === actionId,
      )
    } catch (err) {
      return refuse(cameraId, 'unavailable', 'the camera links could not be read', {
        actionId,
        error: errorText(err),
      })
    }
    if (!linked) {
      return refuse(cameraId, 'not-linked', 'the action is not linked to this camera', {
        actionId,
        userId: caller.userId,
      })
    }
    try {
      const result = await actions().run({
        actionId,
        deviceId: cameraId,
        caller,
      })
      if (result.outcome === 'ran' || result.outcome === 'started') {
        log('info', cameraId, 'camera control ran an action', {
          actionId,
          runId: result.runId,
          userId: caller.userId,
        })
        return { status: 'ok' }
      }
      return refuse(cameraId, 'unavailable', `the action did not run (${result.outcome})`, {
        actionId,
        runId: result.runId,
        ...(result.message === undefined ? {} : { message: result.message }),
      })
    } catch (err) {
      const code = actionErrorCode(err)
      const reason: CameraControlRefusal =
        code === 'not-linked'
          ? 'not-linked'
          : code === 'template-scope'
            ? 'no-access'
            : 'unavailable'
      return refuse(cameraId, reason, 'the action was refused', {
        actionId,
        userId: caller.userId,
        error: errorText(err),
      })
    }
  }

  const runDevice = async (
    cameraId: number,
    targetId: number,
    control: string,
    caller: CapCaller,
  ): Promise<CameraControlsRunResult> => {
    let shown: readonly ShownDevice[]
    try {
      shown = await shownDevices(cameraId)
    } catch (err) {
      return refuse(cameraId, 'unavailable', 'the linked devices could not be read', {
        targetDeviceId: targetId,
        error: errorText(err),
      })
    }
    const device = shown.find((d) => d.linked.deviceId === targetId)
    if (device === undefined) {
      return refuse(cameraId, 'not-linked', 'the device is not linked to this camera', {
        targetDeviceId: targetId,
        userId: caller.userId,
      })
    }
    const found = runnableControl(device.features, control)
    if (found === null) {
      return refuse(cameraId, 'not-linked', 'the device offers no such control', {
        targetDeviceId: targetId,
        control,
      })
    }
    const method = found.action.method
    const subject = await deps.subject(caller.userId)
    const allowed =
      subject !== null &&
      (subject.isAdmin ||
        checkScopeAccess(
          subject.scopes,
          `${kebabToCamel(found.cap)}.${method}`,
          { deviceId: targetId },
          deps.lookup,
        ).ok)
    if (!allowed) {
      return refuse(cameraId, 'no-access', 'the subject may not run this on the device', {
        targetDeviceId: targetId,
        control,
        userId: caller.userId,
      })
    }
    const provider = deps.deviceProvider(found.cap, targetId)
    const call: unknown = provider === null ? undefined : provider[method]
    if (typeof call !== 'function') {
      return refuse(cameraId, 'unavailable', 'no provider serves the control', {
        targetDeviceId: targetId,
        cap: found.cap,
        method,
      })
    }
    try {
      await Reflect.apply(call, provider, [{ deviceId: targetId, ...found.action.args }])
    } catch (err) {
      return refuse(cameraId, 'unavailable', 'the device command failed', {
        targetDeviceId: targetId,
        control,
        error: errorText(err),
      })
    }
    log('info', cameraId, 'camera control ran a device command', {
      targetDeviceId: targetId,
      control,
      userId: caller.userId,
    })
    return { status: 'ok' }
  }

  return {
    list,
    run: async (input) =>
      input.target.kind === 'action'
        ? runAction(input.deviceId, input.target.actionId, input.caller)
        : runDevice(input.deviceId, input.target.deviceId, input.target.control, input.caller),
  }
}
