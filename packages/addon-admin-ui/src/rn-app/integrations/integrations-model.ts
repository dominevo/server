/**
 * integrations-model — what the Integrations screens decide from the hub answers, pure: the status of an
 * instance, which devices belong to which integration, what the search keeps, and what the catalogue can
 * offer from a phone. The same rules as the web Admin, restated because the app bundles no library.
 */
import type {
  DeviceRow,
  InstanceDescription,
  InstanceRecord,
  IntegrationRow,
  ProviderType,
} from './integrations-schemas.js'

/** The kit's status vocabulary (`StatusKind`), restated so this file stays free of the host module. */
export type IntegrationStatus = 'online' | 'degraded' | 'failed' | 'offline' | 'unknown'

/** Why an instance has the status it has; each is a sentence in the catalog. */
export type StatusReason =
  | 'disabled'
  | 'addonStopped'
  | 'addonCrashed'
  | 'addonUnknown'
  | 'notConfigured'
  | 'instanceError'
  | 'instanceOff'
  | 'running'

export interface StatusVerdict {
  readonly status: IntegrationStatus
  readonly reason: StatusReason
  /** The provider's own words for the state, when it gave any. */
  readonly detail: string | null
}

const RUNNING = 'running'
const CRASHED = 'crashed'
const STOPPED = 'stopped'

/** The verdict the list can give: the switch and the provider addon's process, nothing else is known there. */
export function listStatus(row: IntegrationRow): StatusVerdict {
  if (!row.enabled) return { status: 'offline', reason: 'disabled', detail: null }
  if (row.processState === RUNNING) return { status: 'online', reason: 'running', detail: null }
  if (row.processState === CRASHED)
    return { status: 'failed', reason: 'addonCrashed', detail: null }
  if (row.processState === STOPPED)
    return { status: 'offline', reason: 'addonStopped', detail: null }
  return { status: 'unknown', reason: 'addonUnknown', detail: null }
}

/**
 * The verdict of the detail: the list's, refined by what the provider says about the instance. A
 * provider that is not running cannot be asked, so its instance record never overrides that.
 */
export function detailStatus(row: IntegrationRow, instance: InstanceRecord | null): StatusVerdict {
  const base = listStatus(row)
  if (base.reason !== 'running' || instance === null) return base
  const detail = instance.stateDetail ?? instance.stateLabel
  if (instance.state === 'error') return { status: 'failed', reason: 'instanceError', detail }
  if (!instance.configured) return { status: 'degraded', reason: 'notConfigured', detail }
  if (instance.state === 'off') return { status: 'offline', reason: 'instanceOff', detail }
  return { ...base, detail }
}

/** A device's children count as devices of their own only under these parents (a recorder's cameras). */
const PARENT_AS_OWNER_TYPES: ReadonlySet<string> = new Set(['nvr'])

/** The devices that count as one each: top-level ones, a recorder's children, and orphans. */
export function countableDevices(devices: readonly DeviceRow[]): readonly DeviceRow[] {
  const byId = new Map(devices.map((d) => [d.id, d]))
  return devices.filter((d) => {
    if (d.parentDeviceId === null) return true
    const parent = byId.get(d.parentDeviceId)
    return parent === undefined || PARENT_AS_OWNER_TYPES.has(parent.type.toLowerCase())
  })
}

/**
 * Which integration each device belongs to: its `integrationId` first; a device that names none
 * belongs to the FIRST integration of its addon. A device naming an integration nobody lists belongs
 * to none.
 */
export function devicesByIntegration(
  integrations: readonly IntegrationRow[],
  devices: readonly DeviceRow[],
): ReadonlyMap<string, readonly DeviceRow[]> {
  const ids = new Set(integrations.map((i) => i.id))
  const firstOfAddon = new Map<string, string>()
  for (const i of integrations) {
    if (!firstOfAddon.has(i.addonId)) firstOfAddon.set(i.addonId, i.id)
  }
  const out = new Map<string, DeviceRow[]>()
  for (const device of countableDevices(devices)) {
    const named = device.integrationId !== null && device.integrationId !== ''
    const owner = named ? device.integrationId : (firstOfAddon.get(device.addonId) ?? null)
    if (owner === null || !ids.has(owner)) continue
    out.set(owner, [...(out.get(owner) ?? []), device])
  }
  return out
}

/** The provider's display name per addon id; an addon the catalogue does not list keeps its id. */
export function providerNames(types: readonly ProviderType[]): ReadonlyMap<string, string> {
  return new Map(types.map((t) => [t.addonId, t.name]))
}

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

/** Case- and accent-insensitive; an empty query keeps everything. */
export function matches(query: string, ...texts: readonly string[]): boolean {
  const q = fold(query.trim())
  return q === '' || texts.some((text) => fold(text).includes(q))
}

/** The instances the search keeps (by instance name, provider name or addon id), by name. */
export function searchIntegrations(
  rows: readonly IntegrationRow[],
  names: ReadonlyMap<string, string>,
  query: string,
): readonly IntegrationRow[] {
  return rows
    .filter((row) => matches(query, row.name, names.get(row.addonId) ?? '', row.addonId))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * What picking a provider does in this app. `form`: its create form opens. `create`: it needs no
 * settings, the integration is made on confirmation. `open`: it holds one instance and that instance
 * exists, so the row opens it. `web`: it is set up by linking an account in a browser flow, which this
 * app does not have.
 */
export type CatalogueAction = 'form' | 'create' | 'open' | 'web'

export interface CatalogueEntry {
  readonly type: ProviderType
  readonly action: CatalogueAction
}

export function catalogueAction(type: ProviderType): CatalogueAction {
  if (!type.canAdd) return type.existing.length > 0 ? 'open' : 'web'
  if (type.mode === 'broker') return 'web'
  return type.mode === 'standalone' ? 'create' : 'form'
}

/** Every provider, never filtered on what it can do: a provider that cannot be added here says why. */
export function catalogue(
  types: readonly ProviderType[],
  query: string,
): readonly CatalogueEntry[] {
  return types
    .filter((type) => matches(query, type.name, type.description, type.addonId))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((type) => ({ type, action: catalogueAction(type) }))
}

/** The name a new integration starts with: the product, then a number when it is already taken. */
export function proposedName(type: ProviderType, taken: readonly string[]): string {
  const base = type.providerLabel ?? type.name
  if (!taken.includes(base)) return base
  let n = 2
  while (taken.includes(`${base} ${String(n)}`)) n++
  return `${base} ${String(n)}`
}

const DEVICE_PROVIDER_CAP = 'device-provider'

/**
 * The kind a create names. A provider with one kind names none. A provider that is also something
 * else (a broker and its integrations) creates the kind that brings devices; when that is not exactly
 * one, there is no kind this app can pick and the answer is `null`.
 */
export function createKind(
  description: InstanceDescription,
): { readonly kind: string | undefined } | null {
  if (description.kinds.length === 1) return { kind: undefined }
  const providers = description.kinds.filter((k) => k.functionCap === DEVICE_PROVIDER_CAP)
  const only = providers.length === 1 ? providers[0] : undefined
  return only === undefined ? null : { kind: only.id }
}

/** Whether a connection test of this instance really asks the remote. */
export function canTestInstance(description: InstanceDescription, kindId: string): boolean {
  const kind = description.kinds.find((k) => k.id === kindId)
  return kind?.canTest ?? description.canTest
}
