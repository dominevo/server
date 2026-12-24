/**
 * The devices a rule of an addon names (planning#1504): its kind says in which `config` keys they
 * are (`deviceFields`). The hub's front door reads them here on a save, and the addon reads them
 * here again when it sends, so both look at the same devices.
 */

export interface RuleDevices {
  /** The named device ids, each once. */
  readonly deviceIds: readonly number[]
  /** The fields that hold something that is no device id. */
  readonly unreadable: readonly string[]
}

function deviceIdOf(value: unknown): number | null {
  const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof id === 'number' && Number.isSafeInteger(id) && id >= 0 ? id : null
}

/** An absent field, `null`, `''` and an empty list name no device. */
export function ruleDevicesOf(
  deviceFields: readonly string[] | undefined,
  config: Readonly<Record<string, unknown>>,
): RuleDevices {
  const deviceIds = new Set<number>()
  const unreadable = new Set<string>()
  for (const field of deviceFields ?? []) {
    const value = config[field]
    if (value === undefined || value === null || value === '') continue
    for (const item of Array.isArray(value) ? value : [value]) {
      const id = deviceIdOf(item)
      if (id === null) unreadable.add(field)
      else deviceIds.add(id)
    }
  }
  return { deviceIds: [...deviceIds], unreadable: [...unreadable] }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fieldKeys(node: unknown, into: Set<string>): Set<string> {
  if (Array.isArray(node)) {
    for (const item of node) fieldKeys(item, into)
  } else if (isRecord(node)) {
    if (typeof node['type'] === 'string' && typeof node['key'] === 'string') into.add(node['key'])
    for (const value of Object.values(node)) fieldKeys(value, into)
  }
  return into
}

/** What a kind declares about its settings, as far as its device fields are concerned. */
export interface DeviceFieldsOfKind {
  readonly deviceFields?: readonly string[] | undefined
  readonly form: unknown
  readonly defaults: Readonly<Record<string, unknown>>
}

/**
 * The `deviceFields` that are neither a field of the form nor a key of the defaults: a misspelt
 * name would leave its devices unchecked, so a kind that has one is not a readable kind.
 */
export function unknownDeviceFields(kind: DeviceFieldsOfKind): string[] {
  const known = fieldKeys(kind.form, new Set(Object.keys(kind.defaults)))
  return (kind.deviceFields ?? []).filter((field) => !known.has(field))
}
