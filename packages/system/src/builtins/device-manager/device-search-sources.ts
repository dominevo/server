/**
 * The capability-aware sources `deviceManager.search` runs on (planning#1200).
 *
 * A WRAPPER cap (`camera-streams`, `snapshot`, `recording`) is a binding a
 * device HOLDS, so it counts for compatibility (`requires.caps`): a camera is its
 * camera-streams binding. It carries no wireable values and no status slice, so it
 * is dropped only where values are derived (`fieldsOf`) and where status is read.
 */
import type { CapabilityDefinition, DeviceBindingEntry } from '@dominevo/types'
import type { SearchCapFields } from './device-search.js'

/** The slice of the capability registry the search sources read. */
export interface CapDefinitionLookup {
  readonly getDefinition: (cap: string) => CapabilityDefinition | null | undefined
}

export interface SearchCapSourcesDeps {
  readonly registry: CapDefinitionLookup | undefined
  readonly bindingsBatch: (
    deviceIds: readonly number[],
  ) => Promise<ReadonlyArray<{ deviceId: number; entries: readonly DeviceBindingEntry[] }>>
  readonly wireableEntry: (cap: string, def: CapabilityDefinition) => SearchCapFields | null
}

export interface SearchCapSources {
  readonly boundCaps: (deviceIds: readonly number[]) => Promise<Map<number, readonly string[]>>
  readonly fieldsOf: (cap: string) => SearchCapFields | null
  /** The caps whose live status can be read: wrapper caps have no status slice. */
  readonly statusCaps: (caps: readonly string[]) => readonly string[]
}

export function makeSearchCapSources(deps: SearchCapSourcesDeps): SearchCapSources {
  const isWrapper = (cap: string): boolean => deps.registry?.getDefinition(cap)?.kind === 'wrapper'
  return {
    boundCaps: async (deviceIds) => {
      const out = new Map<number, readonly string[]>()
      for (const { deviceId, entries } of await deps.bindingsBatch(deviceIds)) {
        // A cap the registry does not know is no binding the search can judge.
        out.set(
          deviceId,
          entries.map((e) => e.capName).filter((cap) => deps.registry?.getDefinition(cap)),
        )
      }
      return out
    },
    fieldsOf: (cap) => {
      const def = deps.registry?.getDefinition(cap)
      return def && def.kind !== 'wrapper' ? deps.wireableEntry(cap, def) : null
    },
    statusCaps: (caps) => caps.filter((cap) => !isWrapper(cap)),
  }
}
