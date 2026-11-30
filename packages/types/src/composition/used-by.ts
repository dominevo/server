/**
 * "Used by" for the composition-backed Customize kinds (D1098): which stored
 * compositions READ a device, and what each would lose without it.
 *
 * Computed on read from the owners' stored records, never kept as a second
 * copy (D676); removing a usage edits the OWNER's composition. One function
 * pair serves every kind that stores a source device in a composition feature
 * (field override, power source, lock door sensor, keyed items, event, cap
 * link); kinds that store their device elsewhere (a trigger automation, a
 * linked-devices slot) have their own readers.
 */
import type { CustomizeCatalog } from '../capabilities/customize-catalog.js'
import type { CustomizeKind } from '../capabilities/customize-kinds.js'
import {
  type Composition,
  type CompositionFeature,
  type CompositionFieldsFeature,
  compositionSourceKey,
  fieldReads,
} from './composition.js'
import type { CompositionSourceRef } from './source-ref.js'

/** The kinds whose owner record is a composition feature that names a source device. */
export type CompositionUsageKind = Extract<
  CustomizeKind,
  'field-override' | 'power-source' | 'lock-door-sensor' | 'keyed-items' | 'event' | 'cap-link'
>

/** The part of a fields feature a usage sits in. */
export type UsageSection = 'fields' | 'items' | 'commands'

export interface UsageEntry {
  readonly section: UsageSection
  /** The field path, the item key or the command name. */
  readonly key: string
}

export interface CompositionUsage {
  readonly kind: CompositionUsageKind
  readonly blockId: string
  readonly featureIndex: number
  readonly cap: string
  /** The fields the device feeds, for display; empty for a whole-cap link. */
  readonly fieldPaths: readonly string[]
  /** What removing the usage drops from the feature; empty for a cap link, which goes whole. */
  readonly entries: readonly UsageEntry[]
}

function topLevel(fieldPath: string): string {
  return fieldPath.split(/[.[]/)[0] ?? fieldPath
}

/** Does the cap declare an event target whose stored timestamp or counter is this field? */
function isEventField(catalog: CustomizeCatalog, cap: string, fieldPath: string): boolean {
  const top = topLevel(fieldPath)
  return (catalog[cap]?.targets ?? []).some(
    (target) =>
      target.cardinality === 'event' &&
      (target.timestampPath === top || target.counterPath === top),
  )
}

function readsDevice(
  sources: Parameters<typeof fieldReads>[0],
  ref: CompositionSourceRef,
): boolean {
  const key = compositionSourceKey(ref)
  return fieldReads(sources).some((read) => compositionSourceKey(read.source) === key)
}

function fieldsKind(
  feature: CompositionFieldsFeature,
  catalog: CustomizeCatalog,
  fieldPath: string,
): CompositionUsageKind {
  if (feature.customizeKind === 'power-source' || feature.customizeKind === 'lock-door-sensor') {
    return feature.customizeKind
  }
  return isEventField(catalog, feature.cap, fieldPath) ? 'event' : 'field-override'
}

function fieldsUsages(
  feature: CompositionFieldsFeature,
  index: number,
  blockId: string,
  ref: CompositionSourceRef,
  catalog: CustomizeCatalog,
): readonly CompositionUsage[] {
  const byKind = new Map<CompositionUsageKind, UsageEntry[]>()
  const add = (kind: CompositionUsageKind, entry: UsageEntry): void => {
    byKind.set(kind, [...(byKind.get(kind) ?? []), entry])
  }
  for (const [path, source] of Object.entries(feature.fields)) {
    if (readsDevice(source, ref))
      add(fieldsKind(feature, catalog, path), { section: 'fields', key: path })
  }
  for (const [key, item] of Object.entries(feature.items ?? {})) {
    if (Object.values(item.fields).some((source) => readsDevice(source, ref))) {
      add('keyed-items', { section: 'items', key })
    }
  }
  const key = compositionSourceKey(ref)
  for (const [name, command] of Object.entries(feature.commands ?? {})) {
    const reads = command.kind === 'forward' && compositionSourceKey(command.source) === key
    if (reads) add('field-override', { section: 'commands', key: name })
  }
  return [...byKind].map(([kind, entries]) => ({
    kind,
    blockId,
    featureIndex: index,
    cap: feature.cap,
    fieldPaths: entries.map((e) => e.key),
    entries,
  }))
}

/** Every usage of `ref` in one stored composition. */
export function compositionUsages(
  ref: CompositionSourceRef,
  composition: Composition,
  blockId: string,
  catalog: CustomizeCatalog,
): readonly CompositionUsage[] {
  const key = compositionSourceKey(ref)
  return composition.features.flatMap((feature, index): readonly CompositionUsage[] => {
    if (feature.kind === 'capLink') {
      return compositionSourceKey(feature.source) === key
        ? [
            {
              kind: 'cap-link',
              blockId,
              featureIndex: index,
              cap: feature.cap,
              fieldPaths: [],
              entries: [],
            },
          ]
        : []
    }
    if (feature.kind === 'passthrough') return []
    return fieldsUsages(feature, index, blockId, ref, catalog)
  })
}

function withoutEntries(
  feature: CompositionFieldsFeature,
  entries: readonly UsageEntry[],
): CompositionFieldsFeature {
  const dropped = (section: UsageSection) =>
    new Set(entries.filter((e) => e.section === section).map((e) => e.key))
  const fields = dropped('fields')
  const items = dropped('items')
  const commands = dropped('commands')
  const keptItems = Object.entries(feature.items ?? {}).filter(([key]) => !items.has(key))
  const keptCommands = Object.entries(feature.commands ?? {}).filter(([key]) => !commands.has(key))
  const { items: _items, commands: _commands, ...rest } = feature
  return {
    ...rest,
    fields: Object.fromEntries(Object.entries(feature.fields).filter(([key]) => !fields.has(key))),
    ...(keptItems.length > 0 ? { items: Object.fromEntries(keptItems) } : {}),
    ...(keptCommands.length > 0 ? { commands: Object.fromEntries(keptCommands) } : {}),
  }
}

function isEmpty(feature: CompositionFieldsFeature): boolean {
  return (
    Object.keys(feature.fields).length === 0 &&
    Object.keys(feature.items ?? {}).length === 0 &&
    Object.keys(feature.commands ?? {}).length === 0
  )
}

/**
 * The composition without one usage: its fields, items or commands dropped, and
 * a feature left with nothing dropped whole (a cap link always goes whole). The
 * follow-switch opt-out is never touched: it names no device.
 */
export function withoutUsage(composition: Composition, usage: CompositionUsage): Composition {
  // The feature is found by its cap and shape, not its index: removing one usage
  // must not misaim the next one taken from the same read.
  const isLink = usage.kind === 'cap-link'
  const features = composition.features.flatMap((feature): readonly CompositionFeature[] => {
    if (feature.cap !== usage.cap || (feature.kind === 'capLink') !== isLink) return [feature]
    if (feature.kind !== 'fields') return isLink ? [] : [feature]
    const next = withoutEntries(feature, usage.entries)
    return isEmpty(next) ? [] : [next]
  })
  return { ...composition, features }
}
