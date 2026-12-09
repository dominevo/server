import type { ConfigField, ConfigOption, ConfigUISchema } from '@dominevo/types'

/**
 * The DoorLock attributes an operator sees (and, where the spec allows, edits) as
 * settings of a lock. Pure data + planning: no matter.js import. The LOCK is the
 * authority (D62): a value is read off the attributes the node reported, a write goes
 * to the node as a Matter attribute write, and nothing here is stored in the device
 * config.
 *
 * An attribute is offered only when the lock says it has it: the cluster's
 * `AttributeList` when the node reported it, else the attribute having reported a value
 * at all. A field the lock does not have is never rendered.
 */

/** DoorLock cluster id (`MatterClusterId.DoorLock`, repeated to keep this module import-free). */
export const DOOR_LOCK_CLUSTER_ID = 0x0101

/** Global attribute: the list of attribute ids a cluster instance implements. */
export const ATTRIBUTE_LIST_ID = 0xfffb

/** DoorLock.SupportedOperatingModes: a SET bit means the mode is NOT supported. */
export const SUPPORTED_OPERATING_MODES_ID = 0x0026

/** matter.js attribute names of the writable DoorLock settings (the write is by name). */
export type LockSettingAttributeName =
  | 'actuatorEnabled'
  | 'autoRelockTime'
  | 'soundVolume'
  | 'operatingMode'
  | 'enableOneTouchLocking'
  | 'wrongCodeEntryLimit'
  | 'userCodeTemporaryDisableTime'

interface LockSettingBase {
  /** The settings-form key. */
  readonly key: string
  readonly attributeId: number
  readonly attributeName: LockSettingAttributeName
  readonly label: string
  readonly description?: string
  /** False = shown, never written (the spec makes the attribute read-only). */
  readonly writable: boolean
}

export type LockSettingSpec =
  | (LockSettingBase & { readonly kind: 'boolean' })
  | (LockSettingBase & {
      readonly kind: 'number'
      readonly min: number
      readonly max: number
      readonly unit: string
    })
  | (LockSettingBase & {
      readonly kind: 'select'
      readonly options: readonly ConfigOption[]
    })

/** DoorLock.SoundVolume enum. */
const SOUND_VOLUME_OPTIONS: readonly ConfigOption[] = [
  { value: '0', label: 'Silent' },
  { value: '1', label: 'Low' },
  { value: '3', label: 'Medium' },
  { value: '2', label: 'High' },
]

/** DoorLock.OperatingModeEnum, with the bit its SupportedOperatingModes mask uses. */
const OPERATING_MODES: readonly ConfigOption[] = [
  { value: '0', label: 'Normal' },
  { value: '1', label: 'Vacation' },
  { value: '2', label: 'Privacy' },
  { value: '3', label: 'No remote lock / unlock' },
  { value: '4', label: 'Passage' },
]

export const LOCK_SETTINGS: readonly LockSettingSpec[] = [
  {
    key: 'lockWrongCodeEntryLimit',
    attributeId: 0x0030,
    attributeName: 'wrongCodeEntryLimit',
    label: 'Wrong code entry limit',
    labelKey: 'matter-broker:lock_settings.lockWrongCodeEntryLimit.label',
    description: 'Wrong codes entered in a row before the keypad is disabled.',
    descriptionKey: 'matter-broker:lock_settings.lockWrongCodeEntryLimit.description',
    writable: true,
    kind: 'number',
    min: 1,
    max: 255,
    unit: 'attempts',
  },
  {
    key: 'lockUserCodeTemporaryDisableTime',
    attributeId: 0x0031,
    attributeName: 'userCodeTemporaryDisableTime',
    label: 'Keypad disable time',
    labelKey: 'matter-broker:lock_settings.lockUserCodeTemporaryDisableTime.label',
    description: 'How long the keypad stays disabled after too many wrong codes.',
    descriptionKey: 'matter-broker:lock_settings.lockUserCodeTemporaryDisableTime.description',
    writable: true,
    kind: 'number',
    min: 1,
    max: 255,
    unit: 's',
  },
  {
    key: 'lockOperatingMode',
    attributeId: 0x0025,
    attributeName: 'operatingMode',
    label: 'Operating mode',
    labelKey: 'matter-broker:lock_settings.lockOperatingMode.label',
    writable: true,
    kind: 'select',
    options: OPERATING_MODES,
  },
  {
    key: 'lockActuatorEnabled',
    attributeId: 0x0002,
    attributeName: 'actuatorEnabled',
    label: 'Actuator enabled',
    labelKey: 'matter-broker:lock_settings.lockActuatorEnabled.label',
    writable: false,
    kind: 'boolean',
  },
  {
    key: 'lockAutoRelockTime',
    attributeId: 0x0023,
    attributeName: 'autoRelockTime',
    label: 'Auto-relock time',
    labelKey: 'matter-broker:lock_settings.lockAutoRelockTime.label',
    description: '0 turns auto-relock off.',
    descriptionKey: 'matter-broker:lock_settings.lockAutoRelockTime.description',
    writable: true,
    kind: 'number',
    min: 0,
    max: 3600,
    unit: 's',
  },
  {
    key: 'lockOneTouchLocking',
    attributeId: 0x0029,
    attributeName: 'enableOneTouchLocking',
    label: 'One-touch locking',
    labelKey: 'matter-broker:lock_settings.lockOneTouchLocking.label',
    writable: true,
    kind: 'boolean',
  },
  {
    key: 'lockSoundVolume',
    attributeId: 0x0024,
    attributeName: 'soundVolume',
    label: 'Sound volume',
    labelKey: 'matter-broker:lock_settings.lockSoundVolume.label',
    writable: true,
    kind: 'select',
    options: SOUND_VOLUME_OPTIONS,
  },
]

/** Reads one DoorLock attribute of the lock's endpoint from what the node reported. */
export type LockAttributeReader = (attributeId: number) => unknown

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'bigint') return Number(value)
  return null
}

/** Does the lock implement this attribute? `AttributeList` first, a reported value second. */
export function isLockAttributeSupported(read: LockAttributeReader, attributeId: number): boolean {
  const list = read(ATTRIBUTE_LIST_ID)
  if (Array.isArray(list)) return list.some((id) => asFiniteNumber(id) === attributeId)
  const value = read(attributeId)
  return value !== undefined && value !== null
}

/** The settings this lock has, in display order. */
export function supportedLockSettings(read: LockAttributeReader): readonly LockSettingSpec[] {
  return LOCK_SETTINGS.filter((spec) => isLockAttributeSupported(read, spec.attributeId))
}

/**
 * The operating modes the lock supports. `SupportedOperatingModes` is a bitmap where a
 * SET bit means NOT supported; matter.js may hand it over as a number or as named flags.
 * `null` = the mask has not been reported, so no mode can be offered but the current one.
 */
function supportedOperatingModes(read: LockAttributeReader): readonly ConfigOption[] | null {
  const mask = read(SUPPORTED_OPERATING_MODES_ID)
  const bits = asFiniteNumber(mask)
  if (bits !== null) return OPERATING_MODES.filter((o) => (bits & (1 << Number(o.value))) === 0)
  if (typeof mask === 'object' && mask !== null) {
    const names = ['normal', 'vacation', 'privacy', 'noRemoteLockUnlock', 'passage']
    return OPERATING_MODES.filter((o) => Reflect.get(mask, names[Number(o.value)] ?? '') !== true)
  }
  return null
}

/** The value a settings field shows: numbers as numbers, an enum as its option value. */
export function lockSettingValue(spec: LockSettingSpec, read: LockAttributeReader): unknown {
  const raw = read(spec.attributeId)
  if (spec.kind === 'boolean') return typeof raw === 'boolean' ? raw : null
  const n = asFiniteNumber(raw)
  if (n === null) return null
  return spec.kind === 'select' ? String(n) : n
}

function fieldFor(spec: LockSettingSpec, read: LockAttributeReader): ConfigField {
  const base = {
    key: spec.key,
    label: spec.label,
    ...(spec.description !== undefined ? { description: spec.description } : {}),
    ...(spec.writable ? {} : { disabled: true }),
  }
  if (spec.kind === 'boolean') return { type: 'boolean', style: 'switch', ...base }
  if (spec.kind === 'number') {
    return {
      type: 'number',
      min: spec.min,
      max: spec.max,
      step: 1,
      unit: spec.unit,
      ...base,
    }
  }
  if (spec.attributeName === 'operatingMode') {
    const supported = supportedOperatingModes(read)
    const current = lockSettingValue(spec, read)
    const options = supported ?? spec.options.filter((o) => o.value === current)
    // Without the mask the lock is not asked to change mode: only its current one is shown.
    return {
      type: 'select',
      options,
      ...base,
      ...(supported === null ? { disabled: true } : {}),
    }
  }
  return { type: 'select', options: spec.options, ...base }
}

/** The lock's settings section, or `null` when it has none of these attributes. */
export function buildLockSettingsSchema(read: LockAttributeReader): ConfigUISchema | null {
  const specs = supportedLockSettings(read)
  if (specs.length === 0) return null
  return {
    sections: [
      {
        id: 'lock-settings',
        tab: 'general',
        title: 'Lock',
        titleKey: 'matter-broker:lockSettings.s_lock-settings.title',
        columns: 2,
        fields: specs.map((spec) => fieldFor(spec, read)),
      },
    ],
  }
}

/** The current value per supported key, for `hydrateSchema`. */
export function lockSettingValues(read: LockAttributeReader): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const spec of supportedLockSettings(read)) out[spec.key] = lockSettingValue(spec, read)
  return out
}

/** One attribute write the lock has to receive. */
export interface LockSettingWrite {
  readonly key: string
  readonly attributeId: number
  readonly attributeName: LockSettingAttributeName
  readonly value: number | boolean
}

export interface LockSettingsPlan {
  /** The keys of the patch that are lock settings (handled here, never stored). */
  readonly handled: readonly string[]
  readonly writes: readonly LockSettingWrite[]
  /** Keys the lock does not have, may not be written, or got a value out of range. */
  readonly refused: readonly {
    readonly key: string
    readonly reason: string
  }[]
}

function valueFor(
  spec: LockSettingSpec,
  value: unknown,
  read: LockAttributeReader,
):
  | { readonly ok: true; readonly value: number | boolean }
  | { readonly ok: false; reason: string } {
  if (spec.kind === 'boolean') {
    return typeof value === 'boolean'
      ? { ok: true, value }
      : { ok: false, reason: 'expected a boolean' }
  }
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isInteger(n))
    return { ok: false, reason: 'expected an integer' }
  if (spec.kind === 'number') {
    return n >= spec.min && n <= spec.max
      ? { ok: true, value: n }
      : { ok: false, reason: `outside ${spec.min}..${spec.max}` }
  }
  const allowed =
    spec.attributeName === 'operatingMode' ? (supportedOperatingModes(read) ?? []) : spec.options
  return allowed.some((o) => o.value === String(n))
    ? { ok: true, value: n }
    : { ok: false, reason: 'not a mode the lock supports' }
}

/** Turn a settings patch into the attribute writes it asks for; refuse by name, never skip. */
export function planLockSettingsWrite(
  patch: Readonly<Record<string, unknown>>,
  read: LockAttributeReader,
): LockSettingsPlan {
  const handled: string[] = []
  const writes: LockSettingWrite[] = []
  const refused: { key: string; reason: string }[] = []
  for (const spec of LOCK_SETTINGS) {
    if (!(spec.key in patch) || patch[spec.key] === undefined) continue
    handled.push(spec.key)
    if (!isLockAttributeSupported(read, spec.attributeId)) {
      refused.push({
        key: spec.key,
        reason: 'this lock does not have the attribute',
      })
    } else if (!spec.writable) {
      refused.push({ key: spec.key, reason: 'read-only' })
    } else {
      const checked = valueFor(spec, patch[spec.key], read)
      if (checked.ok) {
        writes.push({
          key: spec.key,
          attributeId: spec.attributeId,
          attributeName: spec.attributeName,
          value: checked.value,
        })
      } else {
        refused.push({ key: spec.key, reason: checked.reason })
      }
    }
  }
  return { handled, writes, refused }
}
