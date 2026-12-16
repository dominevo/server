/**
 * The ONE quick control of a linked device (planning#1173), read off the device
 * vocabulary (D920/D983): which vocabulary action a phone offers, in which
 * state, and whether a second tap is required.
 *
 * What this file holds is only the CHOICE among vocabulary actions — which
 * family offers which, and which direction a known state asks for. Everything
 * an action IS (its cap, method, baked-in args, label) comes from the
 * vocabulary through `findVocabAction`, so a renamed method or a changed arg is
 * followed, and `quick-control.spec.ts` fails when an id here no longer
 * resolves to an action a single tap can run.
 *
 * A control that depends on the current state exists only while that state is
 * KNOWN: an unreadable state is `unknown`, never an invented off (D315, D393),
 * and the entry then carries no control.
 */
import {
  DeviceRole,
  findVocabAction,
  type CameraControl,
  type CameraControlFamily,
  type CameraControlKind,
  type CameraControlState,
  type IndexedVocabAction,
} from '@dominevo/types'

/** One family the phone can drive. */
interface QuickFamily {
  readonly cap: string
  readonly family: CameraControlFamily
  readonly kind: CameraControlKind
  /** A second tap is required before the action runs. */
  readonly confirm: boolean
  /** The status field the state is read from. */
  readonly field: string
  /** The status field value as a state word; `null` when it cannot be read. */
  readonly stateOf: (value: unknown) => string | null
  /** The action for a KNOWN state, or `null` when that state offers none. */
  readonly pick: (state: string) => string | null
  /** Every action id a run may name for this family, in either direction. */
  readonly members: readonly string[]
  /** True when `pick` needs no state at all (a toggle, a press). */
  readonly stateless: boolean
  /** The cap method whose access decides that a person may SEE the device at all. */
  readonly viewMethod: string
}

function stringState(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function booleanState(on: string, off: string): (value: unknown) => string | null {
  return (value) => (typeof value === 'boolean' ? (value ? on : off) : null)
}

/**
 * In the order a device is read when it carries several caps: the one that can
 * hurt most first, so a lock that also reports a switch is a lock.
 *
 * An alarm panel is NOT a family: arming and disarming run through the alarm's
 * own arm path (open-sensor guard, entry/exit delays, state machine,
 * attribution), which a direct vocabulary call to the panel provider would skip.
 */
const FAMILIES: readonly QuickFamily[] = [
  {
    cap: 'lock-control',
    family: 'lock',
    kind: 'lock',
    confirm: true,
    field: 'state',
    stateOf: stringState,
    pick: (state) =>
      state === 'locked' ? 'lock.unlock' : state === 'unlocked' ? 'lock.lock' : null,
    members: ['lock.lock', 'lock.unlock'],
    stateless: false,
    viewMethod: 'getStatus',
  },
  {
    cap: 'cover',
    family: 'cover',
    kind: 'toggle',
    confirm: true,
    field: 'state',
    stateOf: stringState,
    pick: (state) => (state === 'closed' ? 'cover.open' : state === 'open' ? 'cover.close' : null),
    members: ['cover.open', 'cover.close'],
    stateless: false,
    viewMethod: 'getStatus',
  },
  {
    cap: 'siren',
    family: 'siren',
    kind: 'run',
    confirm: true,
    field: 'active',
    stateOf: booleanState('active', 'idle'),
    pick: (state) =>
      state === 'idle' ? 'siren.trigger' : state === 'active' ? 'siren.stop' : null,
    members: ['siren.trigger', 'siren.stop'],
    stateless: false,
    viewMethod: 'getStatus',
  },
  {
    cap: 'switch',
    family: 'switch',
    kind: 'toggle',
    confirm: false,
    field: 'on',
    stateOf: booleanState('on', 'off'),
    pick: () => 'switch.toggle',
    members: ['switch.toggle'],
    stateless: true,
    viewMethod: 'getStatus',
  },
  {
    cap: 'button',
    family: 'button',
    kind: 'press',
    confirm: false,
    field: '',
    stateOf: () => null,
    pick: () => 'button.press',
    members: ['button.press'],
    stateless: true,
    viewMethod: 'press',
  },
]

/** The caps whose status a list needs to read. */
export const QUICK_CONTROL_CAPS: readonly string[] = FAMILIES.map((f) => f.cap)

/** The action a single tap runs, or `null` when it asks the person for a value. */
function tapAction(actionId: string): IndexedVocabAction | null {
  const found = findVocabAction(actionId)
  if (found === undefined) return null
  if ((found.action.openArgs ?? []).some((arg) => arg.optional !== true)) return null
  return found
}

/** Every vocabulary id the table names (the spec checks each one resolves). */
export const QUICK_CONTROL_ACTION_IDS: readonly string[] = FAMILIES.flatMap((f) => f.members)

/** The family of a device, from the caps it carries; `null` when it has none we drive. */
export function quickFamilyOf(features: readonly string[]): QuickFamily | null {
  return FAMILIES.find((f) => features.includes(f.cap)) ?? null
}

/**
 * Roles of a camera's own accessories that ACT on the world (a light, the
 * doorbell button): a switch of the camera's own with one of these roles is shown
 * in a notification by default. Any OTHER switch that is a child of the camera is
 * one of the camera's own functions (PIR, chime silencer, autotrack, night
 * vision, privacy mask, recording, detection): hidden by default, shown only
 * when the operator picks it (planning#1282). A siren is not here: it is off by default.
 */
const ACTUATOR_ROLES: ReadonlySet<string> = new Set([
  DeviceRole.Floodlight,
  DeviceRole.Spotlight,
  DeviceRole.Doorbell,
])

/** What `isShownInNotification` reads of a linked device. */
export interface NotificationDefaultInput {
  readonly cameraId: number
  /** The cap names bound to the device. */
  readonly features: readonly string[]
  readonly info: {
    readonly parentDeviceId?: number | null | undefined
    readonly role?: string | null | undefined
  }
}

/**
 * Whether a linked device is a guarded control: a lock, a gate or garage cover. A phone
 * credential runs it only while the phone is unlocked. A plain cover, a siren and a switch
 * are not guarded (planning#1282).
 */
export function isGuarded(features: readonly string[], role: string | null | undefined): boolean {
  const family = quickFamilyOf(features)
  if (family === null) return false
  if (family.family === 'lock') return true
  return (
    family.family === 'cover' && (role === DeviceRole.CoverGate || role === DeviceRole.CoverGarage)
  )
}

/**
 * Whether a linked device is in the notification controls when the operator made no choice
 * (planning#1282): a switch or a button, and a lock, gate or garage (behind the unlock). A siren
 * and a plain cover are off. A switch that is one of the camera's OWN functions is off unless
 * it is an actuator.
 */
export function isShownInNotification(input: NotificationDefaultInput): boolean {
  const family = quickFamilyOf(input.features)
  if (family === null) return false
  if (family.family === 'siren') return false
  if (family.family === 'cover') return isGuarded(input.features, input.info.role)
  if (family.family !== 'switch') return true
  if (input.info.parentDeviceId !== input.cameraId) return true
  return (
    input.info.role !== null && input.info.role !== undefined && ACTUATOR_ROLES.has(input.info.role)
  )
}

/** What one device offers now. */
export interface QuickControlView {
  readonly family: CameraControlFamily
  readonly state: CameraControlState
  readonly control: CameraControl | null
  readonly confirm: boolean
}

/** The status field of a cap's status slice, read without trusting its shape. */
function fieldOf(status: unknown, field: string): unknown {
  if (status === null || typeof status !== 'object' || field === '') return undefined
  return Reflect.get(status, field)
}

/**
 * The control of one device from the status of its family's cap. `status` is
 * whatever the device-manager answered for that cap: `null` or a shape that
 * does not carry the field is an unknown state.
 */
export function quickControlOf(
  features: readonly string[],
  statusOfCap: (cap: string) => unknown,
): QuickControlView | null {
  const family = quickFamilyOf(features)
  if (family === null) return null
  const word = family.stateOf(fieldOf(statusOfCap(family.cap), family.field))
  const state: CameraControlState = word === null ? { known: false } : { known: true, value: word }
  const actionId = family.stateless ? family.pick('') : word === null ? null : family.pick(word)
  const resolved = actionId === null ? null : tapAction(actionId)
  const control: CameraControl | null =
    actionId === null || resolved === null
      ? null
      : { kind: family.kind, actionId, label: resolved.action.label.en }
  return { family: family.family, state, control, confirm: family.confirm }
}

/** The `<cap>.<method>` path a person needs `view` on to see this device, or `null` when it has no family. */
export function viewPathOf(features: readonly string[]): { cap: string; method: string } | null {
  const family = quickFamilyOf(features)
  return family === null ? null : { cap: family.cap, method: family.viewMethod }
}

/** A run's resolved target: the vocabulary action, when `actionId` is one this device may be driven with. */
export function runnableControl(
  features: readonly string[],
  actionId: string,
): IndexedVocabAction | null {
  const family = quickFamilyOf(features)
  if (family === null || !family.members.includes(actionId)) return null
  return tapAction(actionId)
}
