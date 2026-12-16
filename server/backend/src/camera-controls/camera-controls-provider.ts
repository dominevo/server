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
 *
 * Two gates apply to a linked device on BOTH `list` and `run`, before anything
 * else about it is shown or done: the ownership gate (planning#946,
 * `isOwnedDeviceVisible`) and, for a person who is not an admin, `view` on the
 * device. A device command is observed and followed up exactly like the hub
 * tRPC mount does it (D1022, D1062), with the subject as a `token` actor.
 *
 * A refusal is one of three typed words and always a log line tagged with the
 * camera's `deviceId`. A read that fails is `unavailable`, never "nothing
 * linked" (D315). What the phone is told of a failure is generic; the cause is
 * in the log.
 */
import {
  ActionError,
  kebabToCamel,
  normalizeTokenScopes,
  resolveDeviceIconKey,
  type CameraControlDeviceEntry,
  type CameraControlEntry,
  type CameraControlNotification,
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
import {
  checkScopeAccess,
  isOwnedDeviceVisible,
  runObservedCommand,
  type CommandObserver,
  type DeviceScopeLookup,
} from '@dominevo/server/system'
import {
  QUICK_CONTROL_CAPS,
  isShownInNotification,
  quickControlOf,
  quickFamilyOf,
  runnableControl,
  viewPathOf,
} from './quick-control.js'

/** The slice of a device-scope cap provider a command is called through. */
export type DeviceCommandTarget = Readonly<Record<string, unknown>>

/** The subject of a pass, read fresh: admin bit and the rows that decide a command. */
export interface CameraControlSubject {
  readonly username: string
  readonly isAdmin: boolean
  readonly scopes: readonly UserScope[]
}

/** What the provider reads of a linked device. The real `device-manager` answers a superset. */
export interface ShownDeviceInfo {
  /** Feature TAGS (display hints), never cap names: caps come from `getBindings`. */
  readonly features: readonly string[]
  readonly disabled: boolean
  /** The `DeviceType`: the last step of the icon. */
  readonly type: string
  readonly display?: { readonly hidden?: boolean; readonly icon?: string } | undefined
  /** The device tree parent: a camera's own accessories are its children. */
  readonly parentDeviceId?: number | null | undefined
  /** The semantic `DeviceRole` of an accessory, when its provider set one. */
  readonly role?: string | null | undefined
}

/** The slice of `device-manager` this provider calls. */
export interface DeviceManagerPort {
  getLinkedDevices(input: {
    deviceId: number
  }): Promise<{ readonly devices: readonly LinkedDevice[] }>
  getDevice(input: { deviceId: number }): Promise<ShownDeviceInfo | null>
  /** The operator's per-role display defaults: the icon level the admin's rows read too. */
  getRoleDisplayDefaults(input: Record<string, never>): Promise<{
    readonly defaults: Readonly<Record<string, { readonly icon?: string | undefined }>>
  }>
  /** One call for many devices; a device the answer omits was not read. */
  getBindingsBatch(input: { deviceIds: number[] }): Promise<
    readonly {
      readonly deviceId: number
      readonly entries: readonly { readonly capName: string }[]
    }[]
  >
  /** The caps bound to a device (D12): the only source of what it can do. */
  getBindings(input: {
    deviceId: number
  }): Promise<{ readonly entries: readonly { readonly capName: string }[] }>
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
  /** In-process the cap's admin gate does not apply: the provider reads the hidden ids it needs. */
  getLinks(input: {
    deviceId: number
  }): Promise<{ readonly notificationHiddenActionIds?: readonly string[] | undefined }>
  run(input: { actionId: string; deviceId: number; caller: CapCaller }): Promise<{
    readonly outcome: string
    readonly runId: string
    readonly message?: string | undefined
  }>
}

/** The device command a follow-up is about (the state-refresh hook of the hub, D1062). */
export interface DeviceCommandFollowUpTarget {
  readonly deviceId: number
  readonly capName: string
  readonly method: string
}

/** Runs once the provider's call settled; never throws. */
export type DeviceCommandFollowUp = (
  target: DeviceCommandFollowUpTarget,
  outcome: 'ok' | 'failed',
) => Promise<void>

/** What the phone is told when a list cannot be built; the cause is in the log. */
const LIST_UNAVAILABLE = 'camera controls are unavailable'

export interface CameraControlsDeps {
  /** Resolved per call: the provider may register after this one. `null` = not there (a refusal, never an empty list). */
  readonly deviceManager: () => DeviceManagerPort | null
  readonly actions: () => ActionsPort | null
  /** The provider serving `cap` on `deviceId` (D13), or `null`. */
  readonly deviceProvider: (cap: string, deviceId: number) => DeviceCommandTarget | null
  /**
   * The subject user now, or `null` when it is not an enabled user (fail closed).
   * A read that FAILS throws: that is not "no such user" (D315).
   */
  readonly subject: (userId: string) => Promise<CameraControlSubject | null>
  readonly lookup?: DeviceScopeLookup
  /** The hub's command observer (D1022); absent on a node that audits nothing. */
  readonly commandObserver?: CommandObserver
  readonly commandFollowUp?: DeviceCommandFollowUp
  readonly logger: IScopedLogger
}

/** The user rows the subject lookup reads. */
export function subjectLookup(
  users: Pick<IUserManagementProvider, 'listUsers'>,
): (userId: string) => Promise<CameraControlSubject | null> {
  return async (userId) => {
    if (userId === '') return null
    const user = (await users.listUsers()).find((u) => u.id === userId)
    if (user === undefined || user.disabled === true) return null
    return {
      username: user.username,
      isAdmin: user.isAdmin,
      scopes: normalizeTokenScopes(user.scopes),
    }
  }
}

/** The shown linked devices of a camera and the ones whose read failed. */
interface ShownSet {
  readonly shown: readonly ShownDevice[]
  readonly unreadable: ReadonlySet<number>
}

/** A linked device that is shown: not disabled, not hidden by the operator. */
interface ShownDevice {
  readonly linked: LinkedDevice
  /** What `getDevice` answered: the icon reads its type, role and display override. */
  readonly info: ShownDeviceInfo
  /** The operator's role icon defaults by role; empty when none are set or they could not be read. */
  readonly roleIcons: Readonly<Record<string, string | undefined>>
  /** The cap names bound to the device (`getBindings`), never its feature tags. */
  readonly caps: readonly string[]
  /** Whether the notification shows it, and whether it would without the operator's choice. */
  readonly notification: CameraControlNotification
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

  /**
   * The bound cap names per device (D12): one batch read; a failed batch falls back
   * to one read per device. A device absent from the result was not read.
   */
  const readBoundCaps = async (
    deviceIds: readonly number[],
    cameraId: number,
  ): Promise<ReadonlyMap<number, readonly string[]>> => {
    const out = new Map<number, readonly string[]>()
    if (deviceIds.length === 0) return out
    try {
      const rows = await deviceManager().getBindingsBatch({
        deviceIds: [...deviceIds],
      })
      for (const row of rows)
        out.set(
          row.deviceId,
          row.entries.map((e) => e.capName),
        )
      return out
    } catch (err) {
      log('warn', cameraId, 'the bindings batch failed — reading per device', {
        error: errorText(err),
      })
    }
    for (const deviceId of deviceIds) {
      try {
        const row = await deviceManager().getBindings({ deviceId })
        out.set(
          deviceId,
          row.entries.map((e) => e.capName),
        )
      } catch (err) {
        log('warn', deviceId, 'a linked device bindings could not be read', {
          cameraId,
          error: errorText(err),
        })
      }
    }
    return out
  }

  /** The operator's role icon defaults; a failed read is the built-in icons, logged, never a failed list. */
  const readRoleIcons = async (
    cameraId: number,
  ): Promise<Readonly<Record<string, string | undefined>>> => {
    try {
      const { defaults } = await deviceManager().getRoleDisplayDefaults({})
      return Object.fromEntries(Object.entries(defaults).map(([role, d]) => [role, d.icon]))
    } catch (err) {
      log('warn', cameraId, 'the role icon defaults could not be read — built-in icons used', {
        error: errorText(err),
      })
      return {}
    }
  }

  /**
   * The camera's shown linked devices; throws when the set cannot be read. One
   * device whose own read fails is dropped (warn, tagged by that device) and named
   * in `unreadable`, so a run on it says `unavailable` rather than `not-linked`.
   */
  const shownDevices = async (cameraId: number, includeHidden = false): Promise<ShownSet> => {
    const { devices } = await deviceManager().getLinkedDevices({
      deviceId: cameraId,
    })
    const unreadable = new Set<number>()
    const candidates: { linked: LinkedDevice; info: ShownDeviceInfo }[] = []
    for (const linked of devices) {
      if (linked.deviceId === cameraId) continue
      let info: ShownDeviceInfo | null
      try {
        info = await deviceManager().getDevice({ deviceId: linked.deviceId })
      } catch (err) {
        unreadable.add(linked.deviceId)
        log('warn', linked.deviceId, 'a linked device could not be read — left out', {
          cameraId,
          error: errorText(err),
        })
        continue
      }
      if (info === null || info.disabled || info.display?.hidden === true) continue
      candidates.push({ linked, info })
    }
    const capsOf = await readBoundCaps(
      candidates.map((c) => c.linked.deviceId),
      cameraId,
    )
    const roleIcons = candidates.length === 0 ? {} : await readRoleIcons(cameraId)
    const shown: ShownDevice[] = []
    for (const { linked, info } of candidates) {
      const caps = capsOf.get(linked.deviceId)
      if (caps === undefined) {
        unreadable.add(linked.deviceId)
        log('warn', linked.deviceId, 'a linked device bindings could not be read — left out', {
          cameraId,
        })
        continue
      }
      // "Show in notification": the operator's explicit choice, else the default of the device.
      const choice = linked.notificationOverride
      const byDefault = isShownInNotification({ cameraId, features: caps, info })
      const shownInNotification = choice === 'show' || (choice !== 'hide' && byDefault)
      if (!shownInNotification && !includeHidden) continue
      shown.push({
        linked,
        info,
        roleIcons,
        caps,
        notification: { shown: shownInNotification, byDefault },
      })
    }
    return { shown, unreadable }
  }

  /**
   * May this subject see the device at all: the ownership gate first (an owned
   * device is its owner's, its grantees' and an admin's, whatever the scopes say),
   * then `view` on the device for anyone who is not an admin.
   */
  const visibleTo = (
    subject: CameraControlSubject,
    userId: string,
    device: ShownDevice,
  ): boolean => {
    const targetId = device.linked.deviceId
    if (isOwnedDeviceVisible(userId, subject.isAdmin, targetId, deps.lookup) === false) return false
    if (subject.isAdmin) return true
    const view = viewPathOf(device.caps)
    if (view === null) return false
    return checkScopeAccess(
      subject.scopes,
      `${kebabToCamel(view.cap)}.${view.method}`,
      { deviceId: targetId },
      deps.lookup,
    ).ok
  }

  const deviceEntry = async (
    device: ShownDevice,
    includeHidden: boolean,
  ): Promise<CameraControlDeviceEntry | null> => {
    const caps = QUICK_CONTROL_CAPS.filter((cap) => device.caps.includes(cap))
    if (caps.length === 0) return null
    let statuses: Readonly<Record<string, unknown>> = {}
    try {
      statuses = await deviceManager().getDeviceStatusAggregate({
        deviceId: device.linked.deviceId,
        caps,
      })
    } catch (err) {
      // An unreadable state is unknown, not off; the entry stays and carries no direction.
      log('warn', device.linked.deviceId, 'a linked device state could not be read — unknown', {
        error: errorText(err),
      })
    }
    const view = quickControlOf(device.caps, (cap) => statuses[cap])
    if (view === null) return null
    return {
      kind: 'device',
      deviceId: device.linked.deviceId,
      name: device.linked.name,
      family: view.family,
      ik: resolveDeviceIconKey({
        type: device.info.type,
        role: device.info.role,
        displayIcon: device.info.display?.icon,
        roleIcons: device.roleIcons,
      }),
      state: view.state,
      control: view.control,
      confirm: view.confirm,
      ...(includeHidden ? { notification: device.notification } : {}),
    }
  }

  /**
   * The linked actions the operator keeps out of the notification. A one-shot path never gates on
   * a fallible read (D49): unless `strict` (the editor, which must not show a false "shown"), a
   * failed read is logged and the set is empty.
   */
  const hiddenActionIds = async (
    cameraId: number,
    strict: boolean,
  ): Promise<ReadonlySet<string>> => {
    try {
      const links = await actions().getLinks({ deviceId: cameraId })
      return new Set(links.notificationHiddenActionIds ?? [])
    } catch (err) {
      if (strict) throw err
      log(
        'warn',
        cameraId,
        'the hidden-in-notification action list could not be read — none hidden',
        {
          error: errorText(err),
        },
      )
      return new Set()
    }
  }

  const list = async (input: {
    deviceId: number
    includeHidden?: boolean | undefined
    caller: CapCaller
  }): Promise<CameraControlsListResult> => {
    const cameraId = input.deviceId
    const includeHidden = input.includeHidden === true
    let hiddenActions: ReadonlySet<string>
    let linkedActions: readonly LinkedActionInfo[]
    let visible: readonly ShownDevice[]
    try {
      // The subject first: a user that is gone or disabled sees nothing, linked actions included.
      const subject = await deps.subject(input.caller.userId)
      if (subject === null) throw new Error('the subject is not an enabled user')
      linkedActions = await actions().listForCamera({ deviceId: cameraId })
      hiddenActions = await hiddenActionIds(cameraId, includeHidden)
      const { shown } = await shownDevices(cameraId, includeHidden)
      visible = shown.filter((d) => visibleTo(subject, input.caller.userId, d))
    } catch (err) {
      log('warn', cameraId, 'camera controls list failed — a source could not be read', {
        userId: input.caller.userId,
        error: errorText(err),
      })
      throw new Error(LIST_UNAVAILABLE)
    }
    const entries: CameraControlEntry[] = []
    for (const action of linkedActions) {
      const hidden = hiddenActions.has(action.id)
      if (hidden && !includeHidden) continue
      entries.push({
        kind: 'action',
        actionId: action.id,
        name: action.name,
        needsInput: (action.variables ?? []).length > 0,
        ...(includeHidden ? { notification: { shown: !hidden, byDefault: true } } : {}),
      })
    }
    const devices = await Promise.all(visible.map((d) => deviceEntry(d, includeHidden)))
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
      const hidden = await hiddenActionIds(cameraId, false)
      linked =
        !hidden.has(actionId) &&
        (await actions().listForCamera({ deviceId: cameraId })).some((a) => a.id === actionId)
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
    unlocked: boolean,
  ): Promise<CameraControlsRunResult> => {
    let set: ShownSet
    try {
      set = await shownDevices(cameraId)
    } catch (err) {
      return refuse(cameraId, 'unavailable', 'the linked devices could not be read', {
        targetDeviceId: targetId,
        error: errorText(err),
      })
    }
    if (set.unreadable.has(targetId)) {
      return refuse(cameraId, 'unavailable', 'the device could not be read', {
        targetDeviceId: targetId,
      })
    }
    const device = set.shown.find((d) => d.linked.deviceId === targetId)
    if (device === undefined) {
      return refuse(cameraId, 'not-linked', 'the device is not linked to this camera', {
        targetDeviceId: targetId,
        userId: caller.userId,
      })
    }
    const found = runnableControl(device.caps, control)
    if (found === null) {
      return refuse(cameraId, 'not-linked', 'the device offers no such control', {
        targetDeviceId: targetId,
        control,
      })
    }
    // A phone extension's tap on a lock, cover or siren is allowed only when it states the phone was
    // unlocked, the `confirm` of the entry the list showed (planning#1285).
    if (
      caller.deviceBinding !== undefined &&
      !unlocked &&
      quickFamilyOf(device.caps)?.confirm === true
    ) {
      return refuse(cameraId, 'phone-locked', 'a guarded control needs the phone unlocked', {
        targetDeviceId: targetId,
        control,
        userId: caller.userId,
      })
    }
    const method = found.action.method
    let subject: CameraControlSubject | null
    try {
      subject = await deps.subject(caller.userId)
    } catch (err) {
      return refuse(cameraId, 'unavailable', 'the subject could not be read', {
        targetDeviceId: targetId,
        userId: caller.userId,
        error: errorText(err),
      })
    }
    const allowed =
      subject !== null &&
      visibleTo(subject, caller.userId, device) &&
      (subject.isAdmin ||
        checkScopeAccess(
          subject.scopes,
          `${kebabToCamel(found.cap)}.${method}`,
          { deviceId: targetId },
          deps.lookup,
        ).ok)
    if (subject === null || !allowed) {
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
    const args = { deviceId: targetId, ...found.action.args }
    const target: DeviceCommandFollowUpTarget = {
      deviceId: targetId,
      capName: found.cap,
      method,
    }
    try {
      // The same seams the hub tRPC mount runs a device command through (D1022, D1062).
      await runObservedCommand(
        deps.commandObserver,
        {
          capName: found.cap,
          method,
          args,
          actor: {
            kind: 'user',
            userId: caller.userId,
            username: subject.username,
            credential: 'token',
          },
        },
        () => Reflect.apply(call, provider, [args]),
      )
    } catch (err) {
      await deps.commandFollowUp?.(target, 'failed')
      return refuse(cameraId, 'unavailable', 'the device command failed', {
        targetDeviceId: targetId,
        control,
        error: errorText(err),
      })
    }
    await deps.commandFollowUp?.(target, 'ok')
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
        : runDevice(
            input.deviceId,
            input.target.deviceId,
            input.target.control,
            input.caller,
            input.unlocked === true,
          ),
  }
}
