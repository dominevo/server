/**
 * device-header-model — what the device header and its actions menu derive from the hub's answers,
 * pure: which integration serves the device, who owns it, its battery and network link, its glyph and
 * which actions the menu offers. The rules are the web device page's own, restated without the web
 * runtime; the feature ids are pinned to `@dominevo/types` by this file's spec.
 */
import type { IntegrationRow } from '../../integrations/integrations-schemas.js'
import type { OwnerUser, PowerStatus, StateSnapshot } from './detail-schemas.js'

/** `DeviceFeature` ids the screen decides on (the bundle carries no runtime of `@dominevo/types`). */
export const FEATURE_REBOOTABLE = 'rebootable'
export const FEATURE_BATTERY_OPERATED = 'battery-operated'
export const FEATURE_RESYNCABLE = 'resyncable'
/** `DeviceType` ids the screen decides on. */
export const TYPE_CAMERA = 'camera'
export const TYPE_CONTAINER = 'container'
/** The state slices the header reads. */
export const CAP_BATTERY = 'battery'
export const CAP_NETWORK_LINK = 'network-link'

export interface IntegrationSubject {
  readonly integrationId: string | null
  readonly addonId: string
}

export type DeviceIntegration =
  /** The integrations read has not answered: nothing is claimed. */
  | { readonly kind: 'unknown' }
  | { readonly kind: 'resolved'; readonly integration: IntegrationRow }
  /** The device names an integration (or an addon) no integration row matches. */
  | { readonly kind: 'orphan' }
  | { readonly kind: 'unlinked' }

export function resolveDeviceIntegration(
  device: IntegrationSubject,
  integrations: readonly IntegrationRow[] | null,
): DeviceIntegration {
  if (integrations === null) return { kind: 'unknown' }
  if (device.integrationId !== null && device.integrationId !== '') {
    const hit = integrations.find((row) => row.id === device.integrationId)
    return hit === undefined ? { kind: 'orphan' } : { kind: 'resolved', integration: hit }
  }
  if (device.addonId !== '') {
    const hit = integrations.find((row) => row.addonId === device.addonId)
    return hit === undefined ? { kind: 'orphan' } : { kind: 'resolved', integration: hit }
  }
  return { kind: 'unlinked' }
}

/** The header's integration line: the integration's name, else the addon that owns the device. */
export function integrationName(device: IntegrationSubject, resolved: DeviceIntegration): string {
  return resolved.kind === 'resolved' ? resolved.integration.name : device.addonId
}

/**
 * What "Restart …" names: the integration only when its addon is the one serving this device, else
 * the addon id — restarting restarts the addon's runner, whatever the integration is called.
 */
export function restartTargetName(device: IntegrationSubject, resolved: DeviceIntegration): string {
  return resolved.kind === 'resolved' && resolved.integration.addonId === device.addonId
    ? resolved.integration.name
    : device.addonId
}

/** The owner tag of a personal device; `null` while the users are unknown or the owner is not listed. */
export function ownerLabel(
  ownerUserId: string | null,
  users: readonly OwnerUser[] | null,
): string | null {
  if (ownerUserId === null || users === null) return null
  const user = users.find((u) => u.id === ownerUserId)
  if (user === undefined) return null
  const display = user.displayName?.trim() ?? ''
  return display === '' ? user.username : display
}

export type BatteryCharging = 'dc' | 'solar' | 'none' | 'unknown'
export interface BatteryBadge {
  /** 0–100, or `null` when the device did not report a level. */
  readonly level: number | null
  readonly charging: BatteryCharging
}

function chargingOf(raw: unknown): BatteryCharging {
  return raw === 'dc' || raw === 'solar' || raw === 'none' ? raw : 'unknown'
}

/** Only a battery-operated device has a battery badge, and only once its slice is known. */
export function batteryBadge(
  features: readonly string[],
  snapshot: StateSnapshot | null,
): BatteryBadge | null {
  if (!features.includes(FEATURE_BATTERY_OPERATED)) return null
  const slice = snapshot?.[CAP_BATTERY]
  if (slice === undefined) return null
  const level = slice.level
  return {
    level: typeof level === 'number' && Number.isFinite(level) ? Math.round(level) : null,
    charging: chargingOf(slice.charging),
  }
}

export type NetworkLinkType = 'wifi' | 'ethernet' | 'cellular' | 'unknown'
export interface NetworkLinkBadge {
  readonly type: NetworkLinkType
  /** 0–100, or `null`. */
  readonly signal: number | null
  readonly ssid: string | null
}

function linkTypeOf(raw: unknown): NetworkLinkType {
  return raw === 'wifi' || raw === 'ethernet' || raw === 'cellular' ? raw : 'unknown'
}

export function networkLinkBadge(snapshot: StateSnapshot | null): NetworkLinkBadge | null {
  const slice = snapshot?.[CAP_NETWORK_LINK]
  if (slice === undefined) return null
  const signal = slice.signal
  const ssid = slice.ssid
  return {
    type: linkTypeOf(slice.type),
    signal: typeof signal === 'number' && Number.isFinite(signal) ? Math.round(signal) : null,
    ssid: typeof ssid === 'string' && ssid !== '' ? ssid : null,
  }
}

const NETWORK_GLYPHS: Readonly<Record<NetworkLinkType, string>> = {
  wifi: 'wifi',
  ethernet: 'ethernet-port',
  cellular: 'signal',
  unknown: 'network',
}
export function networkGlyph(type: NetworkLinkType): string {
  return NETWORK_GLYPHS[type]
}

/**
 * The icon of each device type: `DEVICE_TYPE_ICON` of `@dominevo/types`, restated because the bundle
 * carries no runtime of that package. This file's spec holds the two equal.
 */
export const TYPE_GLYPHS: Readonly<Record<string, string>> = {
  camera: 'camera',
  light: 'lightbulb',
  siren: 'siren',
  switch: 'toggle-left',
  sensor: 'activity',
  climate: 'thermometer',
  'heat-pump': 'flame',
  vehicle: 'car',
  'personal-device': 'smartphone',
  'energy-system': 'solar-panel',
  workload: 'server',
  button: 'circle-dot',
  'event-emitter': 'zap',
  update: 'refresh-cw',
  generic: 'box',
  notifier: 'bell',
  script: 'scroll-text',
  automation: 'workflow',
  lock: 'lock',
  cover: 'blinds',
  valve: 'pipette',
  humidifier: 'waves',
  'water-heater': 'bath',
  fan: 'fan',
  'media-player': 'monitor-play',
  'alarm-panel': 'shield-alert',
  control: 'sliders-horizontal',
  presence: 'map-pin',
  weather: 'cloud-sun',
  'weather-station': 'cloud-sun',
  vacuum: 'bot',
  'lawn-mower': 'tractor',
  container: 'box',
  image: 'image',
  'pet-feeder': 'bone',
  'pet-fountain': 'droplets',
  dishwasher: 'waves',
  washer: 'washing-machine',
  dryer: 'wind',
  gateway: 'router',
}
export const FALLBACK_GLYPH = 'box'

/** The operator's icon override wins; then the type's glyph. */
export function deviceGlyph(type: string, displayIcon: string | null): string {
  return displayIcon ?? TYPE_GLYPHS[type] ?? FALLBACK_GLYPH
}

export type DeviceMenuItemId =
  | 'reboot'
  | 'powerOn'
  | 'powerOff'
  | 'forceRestart'
  | 'restartAddon'
  | 'enable'
  | 'disable'
  | 'remove'

export interface DeviceMenuInput {
  /** `null` while the device record is unknown: a feature-gated action is not offered on a guess. */
  readonly features: readonly string[] | null
  readonly disabled: boolean
  /** `null` while the power status is unknown or its read failed. */
  readonly power: PowerStatus | null
}

/** The actions the menu offers, in the web page's order. */
export function deviceMenuItems(input: DeviceMenuInput): readonly DeviceMenuItemId[] {
  const items: DeviceMenuItemId[] = []
  if (input.features?.includes(FEATURE_REBOOTABLE) === true) items.push('reboot')
  const { power } = input
  if (power !== null && power.linked) {
    if (power.switchSettable !== false) items.push('powerOn', 'powerOff')
    // A restart already running cannot be started again.
    if (!power.restartInProgress) items.push('forceRestart')
  }
  items.push('restartAddon', input.disabled ? 'enable' : 'disable', 'remove')
  return items
}
