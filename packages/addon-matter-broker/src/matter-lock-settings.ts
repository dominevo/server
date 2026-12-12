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
  readonly labelKey: string
  readonly description?: string
  readonly descriptionKey?: string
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
  {
    value: '0',
    label: 'Silent',
    labelKey: 'matter-broker:lock_settings.soundVolumeOption.0.label',
  },
  {
    value: '1',
    label: 'Low',
    labelKey: 'matter-broker:lock_settings.soundVolumeOption.1.label',
  },
  {
    value: '3',
    label: 'Medium',
    labelKey: 'matter-broker:lock_settings.soundVolumeOption.3.label',
  },
  {
    value: '2',
    label: 'High',
    labelKey: 'matter-broker:lock_settings.soundVolumeOption.2.label',
  },
]

/** DoorLock.OperatingModeEnum, with the bit its SupportedOperatingModes mask uses. */
const OPERATING_MODES: readonly ConfigOption[] = [
  {
    value: '0',
    label: 'Normal',
    labelKey: 'matter-broker:lock_settings.operatingModeOption.0.label',
  },
  {
    value: '1',
    label: 'Vacation',
    labelKey: 'matter-broker:lock_settings.operatingModeOption.1.label',
  },
  {
    value: '2',
    label: 'Privacy',
    labelKey: 'matter-broker:lock_settings.operatingModeOption.2.label',
  },
  {
    value: '3',
    label: 'No remote lock / unlock',
    labelKey: 'matter-broker:lock_settings.operatingModeOption.3.label',
  },
  {
    value: '4',
    label: 'Passage',
    labelKey: 'matter-broker:lock_settings.operatingModeOption.4.label',
  },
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
    description:
      'Normal and Passage can be set here when the lock supports them. Vacation, Privacy and No remote lock / unlock are never set from here: they cut off or open the door to remote control. The current mode is always shown.',
    descriptionKey: 'matter-broker:lock_settings.lockOperatingMode.description',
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

/** The value a settings field shows: numbers as numbers, an enum as its option value. */
export function lockSettingValue(spec: LockSettingSpec, read: LockAttributeReader): unknown {
  const raw = read(spec.attributeId)
  if (spec.kind === 'boolean') return typeof raw === 'boolean' ? raw : null
  const n = asFiniteNumber(raw)
  if (n === null) return null
  return spec.kind === 'select' ? String(n) : n
}

/** matter.js names of the SupportedOperatingModes bits, by the operating-mode value they stand for. */
const OPERATING_MODE_BIT_NAMES: ReadonlyMap<number, string> = new Map([
  [0, 'normal'],
  [1, 'vacation'],
  [2, 'privacy'],
  [3, 'noRemoteLockUnlock'],
  [4, 'passage'],
])

/**
 * The operating-mode values the lock supports, from its SupportedOperatingModes mask (a SET bit
 * is a mode the lock does NOT support), or `null` when the lock did not report a readable mask.
 * The mask is a number off the wire and a named-bit record in matter.js state.
 */
export function supportedOperatingModeValues(
  read: LockAttributeReader,
): ReadonlySet<number> | null {
  const mask = read(SUPPORTED_OPERATING_MODES_ID)
  const n = asFiniteNumber(mask)
  const unsupported = (mode: number): boolean | null => {
    if (n !== null) return (n & (1 << mode)) !== 0
    if (typeof mask !== 'object' || mask === null) return null
    const bit: unknown = Reflect.get(mask, OPERATING_MODE_BIT_NAMES.get(mode) ?? '')
    return typeof bit === 'boolean' ? bit : null
  }
  const out = new Set<number>()
  for (const mode of OPERATING_MODE_BIT_NAMES.keys()) {
    const bit = unsupported(mode)
    if (bit === null) return null
    if (!bit) out.add(mode)
  }
  return out
}

/**
 * The only modes Dominevo writes: Normal (0) and Passage (4). Vacation, Privacy and
 * NoRemoteLockUnlock can lock Dominevo itself out of remote control, so they are never a target.
 */
const SETTABLE_OPERATING_MODES: ReadonlySet<number> = new Set([0, 4])

/** The modes a write may target: supported by the lock AND settable from here; `null` = unknown. */
function settableOperatingModes(read: LockAttributeReader): ReadonlySet<number> | null {
  const supported = supportedOperatingModeValues(read)
  if (supported === null) return null
  return new Set([...supported].filter((m) => SETTABLE_OPERATING_MODES.has(m)))
}

/** The operating-mode options: the settable modes plus the current one (display), never empty. */
function operatingModeOptions(
  spec: Extract<LockSettingSpec, { kind: 'select' }>,
  read: LockAttributeReader,
): { readonly options: readonly ConfigOption[]; readonly editable: boolean } {
  const settable = settableOperatingModes(read)
  const current = lockSettingValue(spec, read)
  return {
    options: spec.options.filter(
      (o) => o.value === current || (settable?.has(Number(o.value)) ?? false),
    ),
    editable: settable !== null,
  }
}

function fieldFor(spec: LockSettingSpec, read: LockAttributeReader): ConfigField {
  const base = {
    key: spec.key,
    label: spec.label,
    labelKey: spec.labelKey,
    ...(spec.descriptionKey !== undefined ? { descriptionKey: spec.descriptionKey } : {}),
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
    const { options, editable } = operatingModeOptions(spec, read)
    return {
      type: 'select',
      options,
      ...base,
      ...(editable ? {} : { disabled: true }),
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
        titleKey: 'matter-broker:lock_settings.section.title',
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

/** The value the lock holds now, in the shape `valueFor` returns. */
function currentValue(spec: LockSettingSpec, read: LockAttributeReader): number | boolean | null {
  const raw = read(spec.attributeId)
  if (spec.kind === 'boolean') return typeof raw === 'boolean' ? raw : null
  return asFiniteNumber(raw)
}

function valueFor(
  spec: LockSettingSpec,
  value: unknown,
  supported: ReadonlySet<number> | null,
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
  const offered =
    spec.attributeName === 'operatingMode'
      ? spec.options.filter((o) => supported?.has(Number(o.value)) ?? false)
      : spec.options
  return offered.some((o) => o.value === String(n))
    ? { ok: true, value: n }
    : { ok: false, reason: 'not one of the offered values' }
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
    } else if (
      spec.kind === 'select' &&
      spec.attributeName === 'operatingMode' &&
      supportedOperatingModeValues(read) === null
    ) {
      // No readable mask: nothing is known to be safe to write, only an echo of the current mode passes.
      if (String(patch[spec.key]) !== String(currentValue(spec, read))) {
        refused.push({
          key: spec.key,
          reason: 'the lock did not report its supported modes',
        })
      }
    } else if (!spec.writable) {
      // A form echoes the value it shows; only a DIFFERENT value is an attempt to write.
      if (String(patch[spec.key]) !== String(currentValue(spec, read))) {
        refused.push({ key: spec.key, reason: 'read-only' })
      }
    } else {
      const checked = valueFor(spec, patch[spec.key], settableOperatingModes(read))
      if (checked.ok && checked.value === currentValue(spec, read)) {
        // A form posts every field: only what differs from the lock is written.
      } else if (checked.ok) {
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
