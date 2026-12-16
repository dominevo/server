/**
 * Which tile a device is, and which state of that tile it is in (planning#1282).
 *
 * Two pure functions, shared by the hero builder (which adopts the tile's tone
 * and animation when its model names a tile state) and by `projectDeviceTile`:
 * a tone must never be read from one rule here and another there.
 */
import { DeviceRole, DeviceType } from '../device-type.js'
import type { HeroState } from '../hero/hero-state.js'
import { TILE_ROLE_STATES, type TileKind } from './tile-vocabulary.js'

/** The kind and role of a tile; the role is a key of `TILE_ROLE_STATES[kind]`. */
export interface TileIdentity {
  readonly kind: TileKind
  readonly role: string
}

const LIGHT_ROLES: ReadonlySet<string> = new Set([
  DeviceRole.Floodlight,
  DeviceRole.Spotlight,
  DeviceRole.SwitchLight,
])
const HEATER_ROLES: ReadonlySet<string> = new Set([DeviceRole.SwitchHeater])

const COVER_ROLES: Readonly<Record<string, string>> = {
  [DeviceRole.CoverBlind]: 'blind',
  [DeviceRole.CoverShutter]: 'shutter',
  [DeviceRole.CoverAwning]: 'awning',
  [DeviceRole.CoverCurtain]: 'curtain',
  [DeviceRole.CoverGarage]: 'garage',
  [DeviceRole.CoverGate]: 'gate',
  [DeviceRole.CoverDoor]: 'door',
  [DeviceRole.CoverWindow]: 'window',
}

const BINARY_SENSOR_ROLES: Readonly<Record<string, string>> = {
  [DeviceRole.LeakSensor]: 'leak',
  [DeviceRole.SmokeSensor]: 'smoke',
  [DeviceRole.COSensor]: 'smoke',
  [DeviceRole.GasSensor]: 'smoke',
  [DeviceRole.ContactSensor]: 'contact',
  [DeviceRole.MotionSensor]: 'motion',
  [DeviceRole.PirSensor]: 'motion',
}

const GENERIC: TileIdentity = { kind: 'generic', role: 'generic' }

/** The tile a device of `type` and `role` is drawn as. A device with no tile of its own is `generic`. */
export function tileIdentityOf(type: string, role: string | null): TileIdentity {
  const r = role ?? ''
  if (type === DeviceType.Camera) return { kind: 'camera', role: 'camera' }
  if (type === DeviceType.Siren || r === DeviceRole.Siren) return { kind: 'siren', role: 'siren' }
  if (type === DeviceType.Light || LIGHT_ROLES.has(r)) return { kind: 'light', role: 'light' }
  if (type === DeviceType.Fan || r === DeviceRole.SwitchFan) return { kind: 'fan', role: 'fan' }
  if (type === DeviceType.WaterHeater || HEATER_ROLES.has(r))
    return { kind: 'heater', role: 'heater' }
  if (type === DeviceType.Switch) return { kind: 'switch', role: 'plug' }
  if (type === DeviceType.Lock) return { kind: 'lock', role: 'lock' }
  if (type === DeviceType.Cover) return { kind: 'cover', role: COVER_ROLES[r] ?? 'shutter' }
  if (type === DeviceType.Valve) return { kind: 'valve', role: 'valve' }
  if (type === DeviceType.Climate) return { kind: 'climate', role: 'climate' }
  if (type === DeviceType.AlarmPanel) return { kind: 'alarm', role: 'alarm' }
  if (type === DeviceType.Button) return { kind: 'action', role: 'button' }
  if (type === DeviceType.Script || type === DeviceType.Automation) {
    return { kind: 'action', role: 'script' }
  }
  if (type === DeviceType.Vacuum) return { kind: 'vacuum', role: 'vacuum' }
  if (type === DeviceType.LawnMower) return { kind: 'mower', role: 'mower' }
  if (type === DeviceType.MediaPlayer) return { kind: 'media', role: 'media' }
  if (type === DeviceType.Sensor) {
    const binary = BINARY_SENSOR_ROLES[r]
    if (binary !== undefined) return { kind: 'sensor-binary', role: binary }
    if (r === DeviceRole.TemperatureSensor) {
      return { kind: 'sensor-measurement', role: 'temperature' }
    }
  }
  return GENERIC
}

/** What a contribution says about the tile state, ahead of the hero's coarser eight states. */
export interface TileStateReading {
  readonly kind: TileKind
  readonly state: string
}

const ACTIVE: ReadonlySet<HeroState> = new Set(['on', 'running', 'alert'])
const QUIET: ReadonlySet<HeroState> = new Set(['off', 'idle', 'standby'])

/** The state of a kind the hero's eight states are enough to tell; `null` = this kind needs a contribution. */
function fallbackState(identity: TileIdentity, hero: HeroState): string | null {
  const active = ACTIVE.has(hero)
  const quiet = QUIET.has(hero)
  switch (identity.kind) {
    case 'light':
    case 'switch':
    case 'fan':
    case 'generic':
      return active ? 'on' : quiet ? 'off' : null
    case 'heater':
      if (hero === 'idle') return 'idle'
      return active ? 'heating' : quiet ? 'off' : null
    case 'siren':
      return active ? 'sounding' : quiet ? 'silent' : null
    case 'camera':
      return 'idle'
    case 'sensor-binary':
      return binaryFallback(identity.role, hero)
    default:
      return null
  }
}

function binaryFallback(role: string, hero: HeroState): string | null {
  if (hero === 'unknown') return null
  const hit = hero === 'alert' || hero === 'on' || hero === 'running'
  switch (role) {
    case 'leak':
      return hit ? 'wet' : 'dry'
    case 'smoke':
      return hit ? 'smoke' : 'clear'
    case 'contact':
      return hero === 'on' || hero === 'alert' ? 'open' : 'closed'
    default:
      return hit ? 'motion' : 'clear'
  }
}

/** The role's own states, or `null` when `state` is not one of them. */
function allowed(identity: TileIdentity, state: string): boolean {
  const roles: Readonly<Record<string, readonly string[]>> = TILE_ROLE_STATES[identity.kind]
  return roles[identity.role]?.includes(state) === true
}

/**
 * The state of the tile. Offline and unknown come first and are never overruled
 * (D315/D393); a contribution's own reading wins over the hero fallback; a state
 * the role does not have (a window is never `partial`) is read as the nearest it
 * has, and a kind with no reading at all is `unknown`, never a guess.
 */
export function tileStateOf(
  identity: TileIdentity,
  hero: HeroState,
  reading: TileStateReading | undefined,
): string {
  if (hero === 'offline') return 'offline'
  const own = reading !== undefined && reading.kind === identity.kind ? reading.state : null
  const state = own ?? fallbackState(identity, hero)
  if (state === null) return 'unknown'
  if (allowed(identity, state)) return state
  if (state === 'partial' && allowed(identity, 'open')) return 'open'
  return 'unknown'
}
