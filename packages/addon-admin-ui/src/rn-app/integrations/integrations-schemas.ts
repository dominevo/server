/**
 * integrations-schemas — the Integrations section's own declaration of the hub answers it reads, and
 * their parsers, pure. Each parser keeps only what a screen shows. A field the hub may omit is `null`
 * here: absence is "not known", never `0`, `false` or an empty word.
 */
import { bool, isRecord, listOf, num, str, type Parser } from '../shared/parse.js'

/** One row of `integrations.list`: an instance of a provider addon, with its addon's process state. */
export interface IntegrationRow {
  readonly id: string
  readonly addonId: string
  readonly name: string
  readonly enabled: boolean
  /** The provider addon's process: `running`, `stopped`, `crashed`, `unknown`, ... */
  readonly processState: string
  /** A builtin the hub owns: it cannot be created or removed by an operator. */
  readonly fixed: boolean
}

function parseIntegrationRow(raw: unknown): IntegrationRow | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const addonId = str(raw.addonId)
  const name = str(raw.name)
  const enabled = bool(raw.enabled)
  const processState = str(raw.processState)
  if (id === null || addonId === null || name === null) return null
  if (enabled === null || processState === null) return null
  const fixed = isRecord(raw.info) && raw.info.fixed === true
  return { id, addonId, name, enabled, processState, fixed }
}

export const parseIntegrations: Parser<readonly IntegrationRow[]> = listOf(parseIntegrationRow)

export type ProviderMode = 'standalone' | 'account' | 'broker'

/** One row of `integrations.getAvailableTypes`: a provider an integration can be made from. */
export interface ProviderType {
  readonly addonId: string
  readonly name: string
  /** The product name a new integration is named after; `null` takes `name`. */
  readonly providerLabel: string | null
  readonly description: string
  readonly mode: ProviderMode
  readonly canTest: boolean
  /** `false`: the provider holds one instance and it exists. */
  readonly canAdd: boolean
  readonly existing: readonly { readonly id: string; readonly name: string }[]
}

function parseMode(raw: unknown): ProviderMode | null {
  return raw === 'standalone' || raw === 'account' || raw === 'broker' ? raw : null
}

function parseExisting(raw: unknown): { readonly id: string; readonly name: string } | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const name = str(raw.name)
  return id === null || name === null ? null : { id, name }
}

function parseProviderType(raw: unknown): ProviderType | null {
  if (!isRecord(raw)) return null
  const addonId = str(raw.addonId)
  const name = str(raw.name)
  const mode = parseMode(raw.mode)
  const canAdd = bool(raw.canAdd)
  const existing = listOf(parseExisting)(raw.existingInstances)
  if (addonId === null || name === null || mode === null) return null
  if (canAdd === null || existing === null) return null
  return {
    addonId,
    name,
    providerLabel: str(raw.providerLabel),
    description: str(raw.description) ?? '',
    mode,
    canTest: raw.canTest === true,
    canAdd,
    existing,
  }
}

export const parseProviderTypes: Parser<readonly ProviderType[]> = listOf(parseProviderType)

/** One row of `deviceManager.listAll` (slim): what the device list of an integration shows. */
export interface DeviceRow {
  readonly id: number
  readonly name: string
  readonly type: string
  readonly addonId: string
  readonly integrationId: string | null
  readonly parentDeviceId: number | null
  readonly online: boolean
  readonly disabled: boolean
}

function parseDeviceRow(raw: unknown): DeviceRow | null {
  if (!isRecord(raw)) return null
  const id = num(raw.id)
  const name = str(raw.name)
  const type = str(raw.type)
  const addonId = str(raw.addonId)
  const online = bool(raw.online)
  if (id === null || name === null || type === null || addonId === null || online === null) {
    return null
  }
  return {
    id,
    name: str(raw.alias) ?? name,
    type,
    addonId,
    integrationId: str(raw.integrationId),
    parentDeviceId: num(raw.parentDeviceId),
    online,
    disabled: raw.disabled === true,
  }
}

export const parseDevices: Parser<readonly DeviceRow[]> = listOf(parseDeviceRow)

export type InstanceState = 'ok' | 'off' | 'error' | 'unknown'

/** What the provider says about one instance (`integrationInstances.getInstance`). */
export interface InstanceRecord {
  readonly id: string
  readonly name: string
  readonly kind: string
  /** The provider's own rule: the instance has what it needs to connect. */
  readonly configured: boolean
  /** `null`: the provider reports no status for its instances. */
  readonly state: InstanceState | null
  /** The provider's short word for the state ("Signed in", "Token expired"). */
  readonly stateLabel: string | null
  /** The error or the detail behind the state, in the provider's words. */
  readonly stateDetail: string | null
  readonly lastCheckedAt: number | null
  /** The stored values of the instance form; a secret is a view, never text. */
  readonly formValues: Readonly<Record<string, unknown>>
}

function parseState(raw: unknown): InstanceState | null {
  return raw === 'ok' || raw === 'off' || raw === 'error' || raw === 'unknown' ? raw : null
}

/** `null` is malformed; a hub that answers "no such instance" is {@link parseInstanceOrAbsent}. */
function parseInstanceRecord(raw: unknown): InstanceRecord | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const name = str(raw.name)
  const kind = str(raw.kind)
  const configured = bool(raw.configured)
  if (id === null || name === null || kind === null || configured === null) return null
  const status = isRecord(raw.status) ? raw.status : null
  return {
    id,
    name,
    kind,
    configured,
    state: status === null ? null : parseState(status.state),
    stateLabel: status === null ? null : str(status.label),
    stateDetail: status === null ? null : str(status.detail),
    lastCheckedAt: num(raw.lastCheckedAt),
    formValues: isRecord(raw.formValues) ? raw.formValues : {},
  }
}

export const parseInstance: Parser<InstanceRecord> = parseInstanceRecord

/** One kind of instance a provider can hold. */
export interface InstanceKind {
  readonly id: string
  readonly functionCap: string
  /** `null`: the kind says nothing, the provider's `canTest` decides. */
  readonly canTest: boolean | null
}

/** `integrationInstances.describe`: what a provider's instances are. */
export interface InstanceDescription {
  readonly canTest: boolean
  readonly kinds: readonly InstanceKind[]
}

function parseKind(raw: unknown): InstanceKind | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const functionCap = str(raw.functionCap)
  if (id === null || functionCap === null) return null
  return { id, functionCap, canTest: bool(raw.canTest) }
}

export const parseDescription: Parser<InstanceDescription> = (raw) => {
  if (!isRecord(raw)) return null
  const canTest = bool(raw.canTest)
  const kinds = listOf(parseKind)(raw.kinds)
  return canTest === null || kinds === null ? null : { canTest, kinds }
}

export type TestStatus = 'validated' | 'rejected' | 'inconclusive' | 'unsupported'

/** `integrationInstances.testInstance`: what a connection test observed. */
export interface TestResult {
  readonly status: TestStatus
  readonly message: string | null
}

function parseTestStatus(raw: unknown): TestStatus | null {
  return raw === 'validated' ||
    raw === 'rejected' ||
    raw === 'inconclusive' ||
    raw === 'unsupported'
    ? raw
    : null
}

export function parseTestResult(raw: unknown): TestResult | null {
  if (!isRecord(raw)) return null
  const success = bool(raw.success)
  if (success === null) return null
  // A hub from before the four-way status says only yes or no: a "no" there proves nothing either way.
  const status = parseTestStatus(raw.status) ?? (success ? 'validated' : 'inconclusive')
  return { status, message: str(raw.error) ?? str(raw.detail) }
}

/** A create that made no integration: the values named a device that went to another one. */
export interface CreateRedirect {
  readonly integrationId: string
  readonly deviceName: string
}

export interface CreateResult {
  readonly id: string
  readonly redirected: CreateRedirect | null
}

export function parseCreateResult(raw: unknown): CreateResult | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  if (id === null) return null
  const to = isRecord(raw.redirected) ? raw.redirected : null
  const integrationId = to === null ? null : str(to.integrationId)
  const deviceName = to === null ? null : str(to.deviceName)
  return {
    id,
    redirected:
      integrationId === null || deviceName === null ? null : { integrationId, deviceName },
  }
}
