/**
 * The capability-aware sources `deviceManager.search` runs on (planning#1200).
 *
 * A WRAPPER cap (`camera-streams`, `snapshot`, `recording`) is a binding a
 * device HOLDS, so it counts for compatibility (`requires.caps`): a camera is its
 * camera-streams binding. It carries no wireable values and no status slice, so it
 * is dropped only where values are derived (`fieldsOf`) and where status is read
 * (`readStatus`, which makes no read at all when only wrapper caps remain).
 */
import type { CapabilityDefinition, DeviceBindingEntry, ICapabilityRegistry } from '@dominevo/types'
import { deviceKindNames, SUPPORTED_LOCALES } from '@dominevo/types'
import { frameworkCatalogLookup } from '@dominevo/types/node'
import type { DeviceSearchDeps, SearchCapFields } from './device-search.js'
import { wireableEntryForDef } from './device-aggregation.js'

export interface SearchCapSourcesDeps {
  /** The cap's kind, `null` when the registry does not know the cap. */
  readonly capKind: (cap: string) => string | null
  readonly bindingsBatch: (
    deviceIds: readonly number[],
  ) => Promise<ReadonlyArray<{ deviceId: number; entries: readonly DeviceBindingEntry[] }>>
  /** The wireable fields of a known cap. */
  readonly wireableEntry: (cap: string) => SearchCapFields | null
  readonly readStatus: DeviceSearchDeps['readStatus']
}

export type SearchCapSources = Pick<DeviceSearchDeps, 'boundCaps' | 'fieldsOf' | 'readStatus'>

/**
 * The cap's kind as the search judges it. `CapabilityDefinition.kind` is optional and UNSET
 * for a device-native cap (`ambient-light-sensor`, `temperature`...), which is still a known
 * cap: only an undeclared cap is `null` (planning#1323).
 */
export function registryCapKind(
  registry: Pick<ICapabilityRegistry, 'getDefinition'> | undefined,
): (cap: string) => string | null {
  return (cap) => {
    const def = registry?.getDefinition(cap)
    return def === undefined ? null : (def.kind ?? 'native')
  }
}

export function makeSearchCapSources(deps: SearchCapSourcesDeps): SearchCapSources {
  const isWrapper = (cap: string): boolean => deps.capKind(cap) === 'wrapper'
  return {
    boundCaps: async (deviceIds) => {
      const out = new Map<number, readonly string[]>()
      for (const { deviceId, entries } of await deps.bindingsBatch(deviceIds)) {
        // A cap the registry does not know is no binding the search can judge.
        out.set(
          deviceId,
          entries.map((e) => e.capName).filter((cap) => deps.capKind(cap) !== null),
        )
      }
      return out
    },
    fieldsOf: (cap) =>
      deps.capKind(cap) === null || isWrapper(cap) ? null : deps.wireableEntry(cap),
    readStatus: async (deviceIds, caps) => {
      const readable = caps.filter((cap) => !isWrapper(cap))
      return readable.length === 0 ? {} : deps.readStatus(deviceIds, readable)
    },
  }
}

/**
 * What a kind is called, in every language the product ships: the hub does not know
 * which one the asker types in. A fleet has few kinds, so each is worded once.
 */
export function shippedKindNames(): DeviceSearchDeps['kindNames'] {
  const known = new Map<string, readonly string[]>()
  return (type, role) => {
    const key = `${type}/${role ?? ''}`
    const names =
      known.get(key) ??
      deviceKindNames(
        type,
        role,
        SUPPORTED_LOCALES.map((locale) => frameworkCatalogLookup(locale)),
      )
    known.set(key, names)
    return names
  }
}

/**
 * The wireable fields of a cap as the picker lists them. A clock the cap
 * declares (`volatileStateFields`: when the slice was read or changed) is a
 * value a link may follow, never one a person picks.
 */
export function searchFieldsOf(capName: string, def: CapabilityDefinition): SearchCapFields | null {
  const entry = wireableEntryForDef(capName, def)
  if (entry === null) return null
  const clocks = new Set(def.volatileStateFields)
  const fields = entry.fields.filter((f) => f.item === true || !clocks.has(f.path))
  return fields.length === 0 ? null : { ...entry, fields }
}
