/**
 * Writers: a patch in, call descriptors out. A writer owns WHERE edits go
 * (a device's providers, an addon's scoped settings, an integration instance)
 * and how a failure maps back to the keys it concerns. No client, no I/O.
 */
import type { ConfigUISchemaWithValues } from '@dominevo/types'
import { isRecord, reasonText, type CapCall, type CapCallResults } from './cap-call'
import { findWriter } from './schema'
import { diffInstanceValues } from './instance-values'

export type SettingsPatch = Readonly<Record<string, unknown>>

export interface WritePlan {
  readonly calls: readonly CapCall[]
  /** The keys each call carries, same order as `calls`. */
  readonly keysByCall: readonly (readonly string[])[]
  /** Keys the writer has no destination for; reported, never silently lost. */
  readonly dropped: readonly string[]
}

export interface SettingsWriter {
  toCalls(patch: SettingsPatch): WritePlan
  /** key -> error for everything that did not land. Empty means it all did. */
  readFailures(plan: WritePlan, results: CapCallResults): ReadonlyMap<string, string>
}

const EMPTY_PLAN: WritePlan = { calls: [], keysByCall: [], dropped: [] }

function rejectedKeys(
  plan: WritePlan,
  results: CapCallResults,
  perResult: (value: unknown, keys: readonly string[]) => ReadonlyMap<string, string>,
): Map<string, string> {
  const failures = new Map<string, string>()
  plan.calls.forEach((_, index) => {
    const keys = plan.keysByCall[index] ?? []
    const result = results[index]
    if (result === undefined) {
      for (const key of keys) failures.set(key, 'no result')
    } else if (result.status === 'rejected') {
      for (const key of keys) failures.set(key, reasonText(result.reason))
    } else {
      for (const [key, error] of perResult(result.value, keys)) failures.set(key, error)
    }
  })
  return failures
}

interface BatchFailure {
  readonly writerCapName: string
  readonly writerAddonId: string
  readonly error: string
}

function batchFailures(value: unknown): readonly BatchFailure[] {
  if (!isRecord(value) || !Array.isArray(value['failures'])) return []
  const out: BatchFailure[] = []
  for (const item of value['failures']) {
    if (
      isRecord(item) &&
      typeof item['writerCapName'] === 'string' &&
      typeof item['writerAddonId'] === 'string' &&
      typeof item['error'] === 'string'
    ) {
      out.push({
        writerCapName: item['writerCapName'],
        writerAddonId: item['writerAddonId'],
        error: item['error'],
      })
    }
  }
  return out
}

interface DeviceChange {
  readonly writerCapName: string
  readonly writerAddonId: string
  readonly key: string
  readonly value: unknown
}

/**
 * A device's edits, whichever provider owns each key: ALL of them travel in ONE
 * `updateDeviceFieldsBatch`. A provider that refuses its patch does not fail
 * the call, it is listed; only that provider's keys come back.
 */
export function deviceWriter(
  schema: ConfigUISchemaWithValues | null,
  deviceId: number,
): SettingsWriter {
  return {
    toCalls(patch) {
      const changes: DeviceChange[] = []
      const dropped: string[] = []
      for (const [key, value] of Object.entries(patch)) {
        const writer = findWriter(schema, key)
        if (writer === null) dropped.push(key)
        else
          changes.push({
            writerCapName: writer.capName,
            writerAddonId: writer.addonId,
            key,
            value,
          })
      }
      if (changes.length === 0) return { ...EMPTY_PLAN, dropped }
      return {
        calls: [
          {
            cap: 'device-manager',
            method: 'updateDeviceFieldsBatch',
            input: { deviceId, changes },
          },
        ],
        keysByCall: [changes.map((c) => c.key)],
        dropped,
      }
    },
    readFailures(plan, results) {
      const call = plan.calls[0]
      const changes =
        call !== undefined && Array.isArray(call.input['changes']) ? call.input['changes'] : []
      return rejectedKeys(plan, results, (value, keys) => {
        const out = new Map<string, string>()
        for (const failure of batchFailures(value)) {
          let matched = false
          for (const change of changes) {
            if (
              isRecord(change) &&
              change['writerCapName'] === failure.writerCapName &&
              change['writerAddonId'] === failure.writerAddonId &&
              typeof change['key'] === 'string'
            ) {
              out.set(change['key'], failure.error)
              matched = true
            }
          }
          // A refusal that names no change of this call cannot be pinned to a field, and
          // dropping it would read as success: the whole call is treated as refused.
          if (!matched) for (const key of keys) out.set(key, failure.error)
        }
        return out
      })
    },
  }
}

export interface ScopedSettingsTarget {
  readonly addonId: string
  readonly cap: string
  readonly scope: string
  readonly nodeId?: string
}

/** An addon's scoped settings: one `updateScopedSettings` carrying the whole patch. */
export function scopedSettingsWriter(target: ScopedSettingsTarget): SettingsWriter {
  return {
    toCalls(patch) {
      const keys = Object.keys(patch)
      if (keys.length === 0) return EMPTY_PLAN
      return {
        calls: [
          {
            cap: 'addon-settings',
            method: 'updateScopedSettings',
            input: { ...target, patch: { ...patch } },
          },
        ],
        keysByCall: [keys],
        dropped: [],
      }
    },
    readFailures: (plan, results) => rejectedKeys(plan, results, () => new Map()),
  }
}

export interface InstanceTarget {
  readonly id: string
  /** The values the record stores (secrets in their stored view). */
  readonly stored: Readonly<Record<string, unknown>>
}

/**
 * An integration instance: `updateInstance({ id, values })` with only what
 * differs from the stored record. A secret left alone holds its stored view,
 * is equal, and is omitted; one typed differs and travels; one cleared travels
 * as `{ $secretClear: true }`.
 */
export function instanceWriter(target: InstanceTarget): SettingsWriter {
  return {
    toCalls(patch) {
      const values = diffInstanceValues(target.stored, {
        ...target.stored,
        ...patch,
      })
      const keys = Object.keys(values)
      if (keys.length === 0) return EMPTY_PLAN
      return {
        calls: [
          {
            cap: 'integration-instances',
            method: 'updateInstance',
            input: { id: target.id, values },
          },
        ],
        keysByCall: [keys],
        dropped: [],
      }
    },
    readFailures: (plan, results) => rejectedKeys(plan, results, () => new Map()),
  }
}

/**
 * Immediate fields act at once, one call per change, outside the Save batch
 * (the web behaviour, kept on every platform).
 */
export function immediatePlans(writer: SettingsWriter, patch: SettingsPatch): readonly WritePlan[] {
  return Object.entries(patch).map(([key, value]) => writer.toCalls({ [key]: value }))
}
