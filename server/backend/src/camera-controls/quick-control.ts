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
 *
 * A thermostat and a water heater are powered by a MODE (the `power` hint of
 * their cap, planning#1524). Off is the vocabulary's own fixed action. On is
 * the vocabulary's "set mode" action, whose one open argument the HUB supplies:
 * the mode the power button on the device's own page starts (`climateOnModeOf`,
 * `waterHeaterOnModeOf`): the last running mode the hub mirror recorded
 * (`lastActiveMode`, kept only in the mirror) when the device still lists it,
 * else that button's fixed order; no control only when the device has no
 * running mode. The derived power switch deliberately differs (it restores the
 * recorded mode or refuses). The phone never names a mode. Both
 * directions are resolved against the state read at run time. A list of
 * accepted modes that is EMPTY is not known yet and constrains nothing, as a
 * lock or a switch is run without re-reading what it accepts.
 */
import {
  climateControlCapability,
  climateOnModeOf,
  DeviceRole,
  findVocabAction,
  HvacModeSchema,
  waterHeaterCapability,
  waterHeaterOnModeOf,
  type CameraControl,
  type CameraControlFamily,
  type CameraControlKind,
  type CameraControlState,
  type HvacMode,
  type PowerHintMode,
} from '@dominevo/types'

/** The arguments of a device command. */
export type QuickControlArgs = Readonly<Record<string, unknown>>

/** What a state offers: the vocabulary action, and what the hub fills its open arguments with. */
interface QuickPick {
  readonly actionId: string
  /** The value of each open argument the action leaves to its caller. */
  readonly supplied?: QuickControlArgs
  /** Said in place of the vocabulary label when that one names the mechanism ("Set mode"), not the tap. */
  readonly label?: string
}

/** One family the phone can drive. */
interface QuickFamily {
  readonly cap: string
  readonly family: CameraControlFamily
  readonly kind: CameraControlKind
  /** A second tap is required before the action runs. */
  readonly confirm: boolean
  /** The state word of the cap's status; `null` when it cannot be read. */
  readonly stateOf: (status: unknown) => string | null
  /** What a KNOWN state offers, or `null` when that state offers nothing. */
  readonly pick: (state: string, status: unknown) => QuickPick | null
  /** Every action id a run may name for this family, in either direction. */
  readonly members: readonly string[]
  /** True when `pick` needs no state at all (a toggle, a press). */
  readonly stateless: boolean
  /** The cap method whose access decides that a person may SEE the device at all. */
  readonly viewMethod: string
  /**
   * What a run of `actionId` resolves to for the state read NOW, or `null` when the device does
   * not offer it. Absent = the action's arguments are fixed and no state is read.
   */
  readonly atRun?: (actionId: string, status: unknown) => QuickPick | null
}

/** The status field of a cap's status slice, read without trusting its shape. */
function fieldOf(status: unknown, field: string): unknown {
  if (status === null || typeof status !== 'object') return undefined
  return Reflect.get(status, field)
}

function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function stringState(field: string): (status: unknown) => string | null {
  return (status) => stringOf(fieldOf(status, field))
}

function booleanState(field: string, on: string, off: string): (status: unknown) => string | null {
  return (status) => {
    const value = fieldOf(status, field)
    return typeof value === 'boolean' ? (value ? on : off) : null
  }
}

const tap = (actionId: string): QuickPick => ({ actionId })

/** The status field both mode-powered caps list their accepted modes in. */
const AVAILABLE_MODES_FIELD = 'availableModes'
/** The open argument of both "set mode" actions (`quick-control.spec.ts` holds it to the vocabulary). */
const MODE_ARG = 'mode'
/** What the two taps of a mode-powered device are called; the vocabulary names the mechanism. */
const TURN_ON_LABEL = 'Turn on'
const TURN_OFF_LABEL = 'Turn off'

/** A family powered by a mode: its cap's power hint, and the two vocabulary actions of its `set` method. */
interface ModePowerSpec {
  readonly cap: string
  readonly family: CameraControlFamily
  readonly hint: PowerHintMode
  /** The fixed action that sets the off mode. */
  readonly off: string
  /** The action that sets ANY mode: the hub supplies the one `onMode` names. */
  readonly on: string
  /**
   * The mode "turn on" starts, from the modes the device lists and the last one it ran: the rule
   * of the power button on the device's own page, imported, never restated here.
   */
  readonly onMode: (modes: readonly string[], last: string | undefined) => string | null
}

/** A mode word as a thermostat mode, or none when the vocabulary of modes does not hold it. */
function hvacModesOf(mode: string): readonly HvacMode[] {
  const parsed = HvacModeSchema.safeParse(mode)
  return parsed.success ? [parsed.data] : []
}

/** "Turn on", naming the mode that will start: the entry carries no other field for it. */
function turnOnLabel(mode: string): string {
  return `${TURN_ON_LABEL} (${mode.replace(/_/g, ' ')})`
}

function modePowerFamily(spec: ModePowerSpec): QuickFamily {
  const { hint } = spec
  const stateOf = stringState(hint.field)
  /** The modes the device lists; empty = not known yet. */
  const modesOf = (status: unknown): readonly string[] => {
    const listed: unknown = fieldOf(status, AVAILABLE_MODES_FIELD)
    return Array.isArray(listed) ? listed.flatMap((m) => (typeof m === 'string' ? [m] : [])) : []
  }
  /** Off, when the device has an off mode to go to (or has not listed its modes yet). */
  const offPick = (status: unknown): QuickPick | null => {
    const modes = modesOf(status)
    return modes.length === 0 || modes.includes(hint.offValue)
      ? { actionId: spec.off, label: TURN_OFF_LABEL }
      : null
  }
  /** On, in the mode the device page's power button would start. */
  const onPick = (status: unknown): QuickPick | null => {
    const last = stringOf(fieldOf(status, hint.lastField)) ?? undefined
    const modes = modesOf(status)
    const mode = spec.onMode(modes.length === 0 && last !== undefined ? [last] : modes, last)
    return mode === null
      ? null
      : { actionId: spec.on, supplied: { [MODE_ARG]: mode }, label: turnOnLabel(mode) }
  }
  return {
    cap: spec.cap,
    family: spec.family,
    kind: 'toggle',
    confirm: false,
    stateOf,
    pick: (state, status) => (state === hint.offValue ? onPick(status) : offPick(status)),
    members: [spec.off, spec.on],
    stateless: false,
    viewMethod: 'getStatus',
    atRun: (actionId, status) => {
      const state = stateOf(status)
      // An unreadable state runs nothing: neither direction is known to be offered.
      if (state === null) return null
      // Off is repeatable: a device already off is asked for the mode it is in.
      if (actionId === spec.off) return offPick(status)
      return state === hint.offValue ? onPick(status) : null
    },
  }
}

/**
 * In the order a device is read when it carries several caps: the one that can
 * hurt most first, so a lock that also reports a switch is a lock. A thermostat
 * and a water heater come before `switch`: their power is also exposed as a
 * `switch` (`registerPowerSwitch`), and they are not a plug.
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
    stateOf: stringState('state'),
    pick: (state) =>
      state === 'locked' ? tap('lock.unlock') : state === 'unlocked' ? tap('lock.lock') : null,
    members: ['lock.lock', 'lock.unlock'],
    stateless: false,
    viewMethod: 'getStatus',
  },
  {
    cap: 'cover',
    family: 'cover',
    kind: 'toggle',
    confirm: true,
    stateOf: stringState('state'),
    pick: (state) =>
      state === 'closed' ? tap('cover.open') : state === 'open' ? tap('cover.close') : null,
    members: ['cover.open', 'cover.close'],
    stateless: false,
    viewMethod: 'getStatus',
  },
  {
    cap: 'siren',
    family: 'siren',
    kind: 'run',
    confirm: true,
    stateOf: booleanState('active', 'active', 'idle'),
    pick: (state) =>
      state === 'idle' ? tap('siren.trigger') : state === 'active' ? tap('siren.stop') : null,
    members: ['siren.trigger', 'siren.stop'],
    stateless: false,
    viewMethod: 'getStatus',
  },
  modePowerFamily({
    cap: climateControlCapability.name,
    family: 'climate',
    hint: climateControlCapability.power,
    off: 'climate.off',
    on: 'climate.mode',
    onMode: (modes, last) =>
      climateOnModeOf(
        modes.flatMap(hvacModesOf),
        last === undefined ? undefined : hvacModesOf(last)[0],
      ),
  }),
  modePowerFamily({
    cap: waterHeaterCapability.name,
    family: 'water-heater',
    hint: waterHeaterCapability.power,
    off: 'waterHeater.off',
    on: 'waterHeater.mode',
    onMode: waterHeaterOnModeOf,
  }),
  {
    cap: 'switch',
    family: 'switch',
    kind: 'toggle',
    confirm: false,
    stateOf: booleanState('on', 'on', 'off'),
    pick: () => tap('switch.toggle'),
    members: ['switch.toggle'],
    stateless: true,
    viewMethod: 'getStatus',
  },
  {
    cap: 'button',
    family: 'button',
    kind: 'press',
    confirm: false,
    stateOf: () => null,
    pick: () => tap('button.press'),
    members: ['button.press'],
    stateless: true,
    viewMethod: 'press',
  },
]

/** The families powered by a mode. */
const MODE_POWERED: ReadonlySet<CameraControlFamily> = new Set(['climate', 'water-heater'])

/**
 * The caps whose status is the hub MIRROR's effective slice, never the provider's own answer:
 * the last running mode exists only there (`last-active-mode.ts`), and it is the slice the
 * device's tile is built from.
 */
export const MIRROR_STATUS_CAPS: ReadonlySet<string> = new Set(
  FAMILIES.filter((f) => MODE_POWERED.has(f.family)).map((f) => f.cap),
)

/** The caps whose status a list needs to read. */
export const QUICK_CONTROL_CAPS: readonly string[] = FAMILIES.map((f) => f.cap)

/** The device command a single tap runs. */
interface ResolvedTap {
  readonly cap: string
  readonly method: string
  readonly args: QuickControlArgs
  /** English, what the tap does. */
  readonly label: string
}

/** The open arguments of a vocabulary action its caller MUST fill. */
function requiredArgsOf(actionId: string): readonly string[] {
  const found = findVocabAction(actionId)
  return (found?.action.openArgs ?? []).flatMap((arg) => (arg.optional === true ? [] : [arg.key]))
}

/**
 * The command a pick runs, or `null` when a single tap cannot run it: the action is not in the
 * vocabulary, or it asks for a value the hub does not supply (the person would have to).
 */
function tapOf(pick: QuickPick): ResolvedTap | null {
  const found = findVocabAction(pick.actionId)
  if (found === undefined) return null
  const supplied = pick.supplied ?? {}
  if (requiredArgsOf(pick.actionId).some((key) => !(key in supplied))) return null
  return {
    cap: found.cap,
    method: found.action.method,
    args: { ...found.action.args, ...supplied },
    label: pick.label ?? found.action.label.en,
  }
}

/** What a family offers for a status now; `null` when the state is unknown or offers nothing. */
function pickOf(family: QuickFamily, status: unknown): QuickPick | null {
  if (family.stateless) return family.pick('', status)
  const word = family.stateOf(status)
  return word === null ? null : family.pick(word, status)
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
 * (planning#1282): a switch or a button, a thermostat or a water heater (planning#1524), and a
 * lock, gate or garage (behind the unlock). A siren and a plain cover are off. A switch that is
 * one of the camera's OWN functions is off unless it is an actuator.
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
  const status = statusOfCap(family.cap)
  const word = family.stateOf(status)
  const state: CameraControlState = word === null ? { known: false } : { known: true, value: word }
  const pick = pickOf(family, status)
  const resolved = pick === null ? null : tapOf(pick)
  const control: CameraControl | null =
    pick === null || resolved === null
      ? null
      : { kind: family.kind, actionId: pick.actionId, label: resolved.label }
  return { family: family.family, state, control, confirm: family.confirm }
}

/** A cap method, as an access path is built from. */
export interface CapMethod {
  readonly cap: string
  readonly method: string
}

const SWITCH_CAP = 'switch'
const SWITCH_VIEW: CapMethod = { cap: SWITCH_CAP, method: 'getStatus' }
const SWITCH_RUN: CapMethod = { cap: SWITCH_CAP, method: 'toggle' }

/** A mode-powered device that also exposes its power as a `switch`: it was a switch entry before. */
function wasSwitchEntry(family: QuickFamily, features: readonly string[]): boolean {
  return MODE_POWERED.has(family.family) && features.includes(SWITCH_CAP)
}

/**
 * The cap methods ANY of which lets a person SEE this device; empty when it has no family. A
 * thermostat that exposes its power as a switch is also seen through the switch: a person whose
 * access names that cap saw the entry before it had a family of its own, and keeps it. No other
 * family has a second path. Through it the person also reads the mode and the temperatures, and a
 * run (`switch.toggle`) may start a mode nobody recorded, by the device page button's rule.
 */
export function viewPathsOf(features: readonly string[]): readonly CapMethod[] {
  const family = quickFamilyOf(features)
  if (family === null) return []
  const own: CapMethod = { cap: family.cap, method: family.viewMethod }
  return wasSwitchEntry(family, features) ? [own, SWITCH_VIEW] : [own]
}

/** A run's resolved target: the device command behind a control this device may be driven with. */
export interface RunnableControl {
  readonly cap: string
  readonly method: string
  /** The cap methods ANY of which lets a person run it: the command's own, and the switch it replaced. */
  readonly access: readonly CapMethod[]
  /** True when the arguments are read off the device's state now: the caller reads the status first. */
  readonly needsStatus: boolean
  /**
   * The arguments of the call for the status of the family's cap, or `null` when the device no
   * longer offers this control (a "turn on" with no recorded mode, or on a device already running).
   * A control with fixed arguments ignores the status.
   */
  readonly argsFor: (status: unknown) => QuickControlArgs | null
}

/**
 * The command behind `actionId`, when it is one the list can offer for this device: a member of
 * its family. A member whose arguments the hub supplies is resolved against the state at run time,
 * exactly as the list resolved it, so a run never carries a value the phone chose.
 */
export function runnableControl(
  features: readonly string[],
  actionId: string,
): RunnableControl | null {
  const family = quickFamilyOf(features)
  if (family === null || !family.members.includes(actionId)) return null
  const found = findVocabAction(actionId)
  if (found === undefined) return null
  const own: CapMethod = { cap: found.cap, method: found.action.method }
  const access = wasSwitchEntry(family, features) ? [own, SWITCH_RUN] : [own]
  const { atRun } = family
  if (atRun === undefined) {
    const fixed = tapOf(tap(actionId))
    if (fixed === null) return null
    return { ...own, access, needsStatus: false, argsFor: () => fixed.args }
  }
  return {
    ...own,
    access,
    needsStatus: true,
    argsFor: (status) => {
      const pick = atRun(actionId, status)
      return pick === null ? null : (tapOf(pick)?.args ?? null)
    },
  }
}

/**
 * Whether the notification default of a linked device is decided HERE (`isShownInNotification`)
 * for every list that shows it: a switch, a thermostat and a water heater. One default for one
 * stored choice; the tile list reads its default from the tile table for every other device.
 */
export function followsControlDefault(features: readonly string[]): boolean {
  const family = quickFamilyOf(features)
  return family !== null && (family.family === 'switch' || MODE_POWERED.has(family.family))
}
