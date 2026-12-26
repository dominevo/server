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
import { controlsVersionOf } from './controls-version.js'
import {
  cameraControlToneOf,
  deviceTileThermal,
  kebabToCamel,
  resolveDeviceIconKey,
  waterHeaterHeatOf,
  WaterHeaterStatusSchema,
  type CameraControlDeviceEntry,
  type CameraControlEntry,
  type CameraControlRefusal,
  type CameraControlsListResult,
  type CameraControlsRunResult,
  type CapCaller,
  type CameraControlsHasLinkedResult,
  type ICameraControlsProvider,
} from '@dominevo/types'
import {
  actionErrorCode,
  createLinkedSet,
  errorText,
  type LinkedActionInfo,
  type LinkedSetDeps,
  type LinkedSubject,
  type ShownDevice,
  type ShownSet,
} from './linked-set.js'
import {
  MIRROR_STATUS_CAPS,
  QUICK_CONTROL_CAPS,
  isGuarded,
  isShownInNotification,
  quickControlOf,
  quickFamilyOf,
  runnableControl,
  viewPathsOf,
} from './quick-control.js'

/** What the phone is told when a list cannot be built; the cause is in the log. */
const LIST_UNAVAILABLE = 'camera controls are unavailable'

/** The slice of `device-state` this provider calls. */
export interface DeviceStatePort {
  /** The EFFECTIVE slice of a cap in the hub mirror; `null` when none was written. */
  getCapSlice(input: {
    deviceId: number
    capName: string
  }): Promise<Readonly<Record<string, unknown>> | null>
}

/** What the provider is built from: the linked set's, and the hub mirror. */
export interface CameraControlsDeps extends LinkedSetDeps {
  /**
   * Resolved per call; `null` = not there, which fails the read. A thermostat's state is read
   * here, as its tile's is: the last running mode lives only in the mirror.
   */
  readonly deviceState: () => DeviceStatePort | null
}

export function createCameraControlsProvider(deps: CameraControlsDeps): ICameraControlsProvider {
  const linked = createLinkedSet(deps, (input) =>
    isShownInNotification({ cameraId: input.cameraId, features: input.caps, info: input.info }),
  )
  const { actions, log, shownDevices, hiddenActionIds, deviceManager } = linked

  /** May this subject see the device: `view` on the cap of its quick family. */
  const visibleTo = (subject: LinkedSubject, userId: string, device: ShownDevice): boolean => {
    const paths = viewPathsOf(device.caps)
    if (paths.length === 0) return linked.mayView(subject, userId, device.linked.deviceId, null)
    return paths.some((view) =>
      linked.mayView(
        subject,
        userId,
        device.linked.deviceId,
        `${kebabToCamel(view.cap)}.${view.method}`,
      ),
    )
  }

  /**
   * The status of the quick-control caps of a device: the provider's answer, and for a
   * mode-powered cap the mirror's slice. A read that fails throws.
   */
  const statusesOf = async (
    deviceId: number,
    caps: readonly string[],
  ): Promise<Readonly<Record<string, unknown>>> => {
    const polled = caps.filter((cap) => !MIRROR_STATUS_CAPS.has(cap))
    const mirrored = caps.filter((cap) => MIRROR_STATUS_CAPS.has(cap))
    const mirror = mirrored.length === 0 ? null : deps.deviceState()
    if (mirrored.length > 0 && mirror === null) throw new Error('device-state is not available')
    const [fromProvider, fromMirror] = await Promise.all([
      polled.length === 0
        ? Promise.resolve({})
        : deviceManager().getDeviceStatusAggregate({ deviceId, caps: polled }),
      Promise.all(
        mirrored.map(
          async (cap): Promise<[string, unknown]> => [
            cap,
            (await mirror?.getCapSlice({ deviceId, capName: cap })) ?? null,
          ],
        ),
      ),
    ])
    return { ...fromProvider, ...Object.fromEntries(fromMirror) }
  }

  const deviceEntry = async (
    device: ShownDevice,
    includeHidden: boolean,
  ): Promise<CameraControlDeviceEntry | null> => {
    const caps = QUICK_CONTROL_CAPS.filter((cap) => device.caps.includes(cap))
    if (caps.length === 0) return null
    let statuses: Readonly<Record<string, unknown>> = {}
    try {
      statuses = await statusesOf(device.linked.deviceId, caps)
    } catch (err) {
      // An unreadable state is unknown, not off; the entry stays and carries no direction.
      log('warn', device.linked.deviceId, 'a linked device state could not be read — unknown', {
        error: errorText(err),
      })
    }
    const view = quickControlOf(device.caps, (cap) => statuses[cap])
    if (view === null) return null
    // The tile's own temperatures, by the tile's own function over the slice the tile reads
    // (planning#1524).
    const thermal = deviceTileThermal({
      type: device.info.type,
      role: device.info.role ?? null,
      online: device.info.online === true,
      caps: device.caps,
      slices: statuses,
    })
    const water =
      view.family === 'water-heater'
        ? WaterHeaterStatusSchema.safeParse(statuses['water-heater'])
        : null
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
      tone: cameraControlToneOf({
        family: view.family,
        state: view.state.known ? view.state.value : null,
        activity: water?.success === true ? waterHeaterHeatOf(water.data) : undefined,
      }),
      control: view.control,
      ...(thermal === undefined ? {} : { thermal }),
      confirm: view.confirm,
      guarded: isGuarded(device.caps, device.info.role),
      ...(includeHidden ? { notification: device.notification } : {}),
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
    // A phone extension's tap on a GUARDED control (a lock, a gate, garage or door, an alarm) is allowed
    // only when it states the phone was unlocked (planning#1285, #1282).
    if (
      caller.deviceBinding !== undefined &&
      !unlocked &&
      isGuarded(device.caps, device.info.role)
    ) {
      return refuse(cameraId, 'phone-locked', 'a guarded control needs the phone unlocked', {
        targetDeviceId: targetId,
        control,
        userId: caller.userId,
      })
    }
    const method = found.method
    let subject: LinkedSubject | null
    try {
      subject = await deps.subject(caller.userId)
    } catch (err) {
      return refuse(cameraId, 'unavailable', 'the subject could not be read', {
        targetDeviceId: targetId,
        userId: caller.userId,
        error: errorText(err),
      })
    }
    const permitted = subject
    const allowed =
      permitted !== null &&
      visibleTo(permitted, caller.userId, device) &&
      found.access.some((path) =>
        linked.mayRun(permitted, targetId, `${kebabToCamel(path.cap)}.${path.method}`),
      )
    if (subject === null || !allowed) {
      return refuse(cameraId, 'no-access', 'the subject may not run this on the device', {
        targetDeviceId: targetId,
        control,
        userId: caller.userId,
      })
    }
    // A control resolved against the state (a thermostat's off and the mode it returns to) reads
    // the device's state NOW: the phone never names the value, and a list read earlier does not either.
    let status: unknown
    if (found.needsStatus) {
      try {
        status = (await statusesOf(targetId, [found.cap]))[found.cap]
      } catch (err) {
        return refuse(cameraId, 'unavailable', 'the device state could not be read', {
          targetDeviceId: targetId,
          control,
          error: errorText(err),
        })
      }
    }
    const callArgs = found.argsFor(status)
    if (callArgs === null) {
      return refuse(cameraId, 'unavailable', 'the device state no longer offers this control', {
        targetDeviceId: targetId,
        control,
        userId: caller.userId,
      })
    }
    // The same seams the hub tRPC mount runs a device command through (D1022, D1062).
    const ran = await linked.runDeviceCommand({
      targetId,
      cap: found.cap,
      method,
      callArgs,
      userId: caller.userId,
      subject,
    })
    if (ran.status === 'no-provider') {
      return refuse(cameraId, 'unavailable', 'no provider serves the control', {
        targetDeviceId: targetId,
        cap: found.cap,
        method,
      })
    }
    if (ran.status === 'failed') {
      return refuse(cameraId, 'unavailable', 'the device command failed', {
        targetDeviceId: targetId,
        control,
        error: ran.error,
      })
    }
    log('info', cameraId, 'camera control ran a device command', {
      targetDeviceId: targetId,
      control,
      userId: caller.userId,
    })
    return { status: 'ok' }
  }

  /** A linked device the list would give an entry to: it has a quick control family. */
  const offersControl = (device: ShownDevice): boolean =>
    QUICK_CONTROL_CAPS.some((cap) => device.caps.includes(cap)) &&
    quickFamilyOf(device.caps) !== null

  /**
   * Whether `list` would have anything to offer, whoever the caller is: the same linked actions
   * (minus the hidden ones) and the same shown linked devices, without the per-person view gate
   * and without the state reads. A device that does not exist links nothing.
   */
  const hasLinked = async (input: { deviceId: number }): Promise<CameraControlsHasLinkedResult> => {
    const cameraId = input.deviceId
    if (cameraId <= 0) return { linked: false }
    try {
      if ((await deviceManager().getDevice({ deviceId: cameraId })) === null) {
        return { linked: false }
      }
      const hidden = await hiddenActionIds(cameraId, false)
      const actionsLinked = (await actions().listForCamera({ deviceId: cameraId })).some(
        (action) => !hidden.has(action.id),
      )
      if (actionsLinked) return { linked: true }
      const { shown } = await shownDevices(cameraId, false)
      return { linked: shown.some(offersControl) }
    } catch (err) {
      log('warn', cameraId, 'camera controls presence check failed — a source could not be read', {
        error: errorText(err),
      })
      throw new Error(LIST_UNAVAILABLE)
    }
  }

  return {
    list,
    listFor: async (input) => {
      let enabled: boolean
      try {
        enabled = (await deps.subject(input.userId)) !== null
      } catch (err) {
        log('warn', input.deviceId, 'camera controls list failed — the subject could not be read', {
          userId: input.userId,
          error: errorText(err),
        })
        throw new Error(LIST_UNAVAILABLE)
      }
      if (!enabled) return { status: 'refused', reason: 'no-access' }
      const { entries } = await list({
        deviceId: input.deviceId,
        caller: { userId: input.userId, isAdmin: false },
      })
      return { status: 'ok', entries, version: controlsVersionOf(input.deviceId, entries) }
    },
    hasLinked,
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
