/**
 * What an assistant may propose to change, and what stays in the person's own hands (D1294). The
 * rules name what is ALLOWED: another type, or a step nobody thought of, is not proposed. A cover or a
 * switch whose role does not say what it moves is judged by the names and the room it has as well. Pure.
 */
import {
  type ActionStep,
  coverAsksBeforeMoving,
  DeviceRole,
  DeviceType,
  findVocabAction,
  flattenActionSteps,
  isWayIn,
} from '@dominevo/types'
import type { ChangeMethod, DeviceFacts, FactsOf } from './ports.js'

/** What a switch is when it is a lamp or a plug. A siren, a port that powers a camera, a camera's own are none. */
const LAMP_OR_PLUG_ROLES: ReadonlySet<string> = new Set([
  DeviceRole.Outlet,
  DeviceRole.SwitchLight,
  DeviceRole.SwitchFan,
  DeviceRole.SwitchHeater,
  DeviceRole.Floodlight,
  DeviceRole.Spotlight,
])

/** A helper is a plain switch whose role does not say what it moves, as one without a role. */
const isPlainPowerRole = (role: string | null): boolean =>
  role === null || role === DeviceRole.BinaryHelper || LAMP_OR_PLUG_ROLES.has(role)

const PLAIN_COVER_ROLES: ReadonlySet<string> = new Set([
  DeviceRole.CoverBlind,
  DeviceRole.CoverShutter,
  DeviceRole.CoverAwning,
  DeviceRole.CoverCurtain,
  DeviceRole.CoverWindow,
])
/** What warms or cools a room. The cabin of a car and the water of a heat pump always say what they are. */
const ROOM_CLIMATE_ROLES: ReadonlySet<string> = new Set([
  DeviceRole.ClimateThermostat,
  DeviceRole.ClimateAc,
  DeviceRole.ClimateRadiator,
  DeviceRole.ClimateFloor,
  DeviceRole.ClimateHeater,
])

/**
 * A cover or a switch whose role does not say what it moves, with a word for a way in as its own name,
 * the name of what it belongs to, the one of the part it took the place of, or a room. A light is none.
 */
function isNamedWayIn(facts: DeviceFacts): boolean {
  const { type, role, name, room, parentName, alsoCalled } = facts
  const said =
    type === DeviceType.Cover
      ? PLAIN_COVER_ROLES
      : type === DeviceType.Switch
        ? LAMP_OR_PLUG_ROLES
        : null
  if (said === null || (role !== null && said.has(role))) return false
  return [name, parentName, room, ...alsoCalled].some((text) => text !== null && isWayIn(text))
}

export const isPlainPower = (facts: DeviceFacts | undefined): boolean =>
  facts !== undefined &&
  (facts.type === DeviceType.Light || facts.type === DeviceType.Switch) &&
  isPlainPowerRole(facts.role) &&
  !isNamedWayIn(facts)

/** Without a role that says what it is, it is a shutter, as in the rest of the app: unless a name or its room says a way in. */
export const isPlainCover = (facts: DeviceFacts | undefined): boolean =>
  facts?.type === DeviceType.Cover && !coverAsksBeforeMoving(facts.role) && !isNamedWayIn(facts)

/** Without a role it is the thermostat of a room (`climateRoleOf`). */
export const isThermostat = (facts: DeviceFacts | undefined): boolean =>
  facts?.type === DeviceType.Climate && (facts.role === null || ROOM_CLIMATE_ROLES.has(facts.role))

const BY_HAND_TYPES: ReadonlySet<string> = new Set([
  DeviceType.Lock,
  DeviceType.AlarmPanel,
  DeviceType.Siren,
  DeviceType.Valve,
  DeviceType.WaterHeater,
])

/** The app protects it, or a mistake there does harm: it is said so, not "it cannot". */
export const isByHand = (facts: DeviceFacts | undefined): boolean =>
  facts !== undefined &&
  (BY_HAND_TYPES.has(facts.type) ||
    facts.role === DeviceRole.Siren ||
    (facts.type === DeviceType.Cover && coverAsksBeforeMoving(facts.role)) ||
    isNamedWayIn(facts))

/** The steps that only wait, decide, remember, tell or group others (those are judged one by one). */
const QUIET_STEPS: ReadonlySet<string> = new Set([
  'wait',
  'wait-until',
  'stop',
  'set',
  'notify',
  'parallel',
  'repeat',
  'choose',
])
/** What a command of an Action may reach, each on a device of its own plain kind. */
const HARMLESS_CAPS: ReadonlySet<string> = new Set([
  'brightness',
  'color',
  'media-player',
  'fan-control',
])

function commandIsHarmless(
  step: Extract<ReturnType<typeof flattenActionSteps>[number], { kind: 'command' }>,
  facts: FactsOf,
): boolean {
  const { target } = step
  const cap = findVocabAction(step.actionId)?.cap
  if (cap === undefined) return false
  if (target.kind === 'domain') return cap === 'switch' && target.deviceType === DeviceType.Light
  if (target.kind !== 'devices') return false
  return target.ids.every((id) => {
    const device = facts.get(id)
    if (device === undefined || isByHand(device)) return false
    if (cap === 'switch') return isPlainPower(device)
    if (cap === 'climate-control') return isThermostat(device)
    return cap === 'cover' ? isPlainCover(device) : HARMLESS_CAPS.has(cap)
  })
}

/** Whether a call may still be made on what its device is now: the guard its proposal passed. */
export function callIsPlain(method: ChangeMethod, facts: DeviceFacts | undefined): boolean {
  switch (method) {
    case 'switch.setState':
      return isPlainPower(facts)
    case 'cover.open':
    case 'cover.close':
    case 'cover.setPosition':
      return isPlainCover(facts)
    case 'climateControl.setTarget':
      return isThermostat(facts)
    case 'scriptRunner.run':
      return facts?.type === DeviceType.Script
    case 'automationControl.trigger':
      return facts?.type === DeviceType.Automation
    case 'actions.run':
      // Judged by its steps.
      return true
  }
}

/** The devices an Action names, at any depth. */
export const devicesInSteps = (steps: readonly ActionStep[]): readonly number[] => [
  ...new Set(
    flattenActionSteps(steps).flatMap((step) =>
      step.kind === 'command' && step.target.kind === 'devices' ? step.target.ids : [],
    ),
  ),
]

/** Whether all an Action does may be started from a card. */
export const stepsAreHarmless = (steps: readonly ActionStep[], facts: FactsOf): boolean =>
  flattenActionSteps(steps).every(
    (step) =>
      QUIET_STEPS.has(step.kind) || (step.kind === 'command' && commandIsHarmless(step, facts)),
  )
