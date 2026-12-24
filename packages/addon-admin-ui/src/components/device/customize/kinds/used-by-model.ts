/**
 * "Used by" for every Customize kind that stores a source device in somebody
 * else's record (D1098), as pure functions: which stored records read this
 * device, and what removing one of them writes. Nothing is kept: a usage is
 * computed from the owners' records on every read, and a removal is planned
 * against a record read at Save (D49), never against the one the list showed.
 */
import {
  type Composition,
  type CompositionSourceRef,
  type CompositionUsage,
  compositionUsages,
  type CustomizeCatalog,
  type CustomizeKind,
  withoutUsage,
} from '@dominevo/types'

/** The kinds whose linked side is this list. A linked trigger's is the "Controls" section (D1251). */
export type UsedByKind = CompositionUsage['kind'] | 'config-extension'

export const USED_BY_KINDS: readonly UsedByKind[] = [
  'field-override',
  'power-source',
  'lock-door-sensor',
  'keyed-items',
  'event',
  'cap-link',
  'config-extension',
]

/** A stored record that reads the device, as a line of the table. */
export interface UsedByEntry {
  /** Stable across reads: what a draft removal names. */
  readonly key: string
  readonly kind: UsedByKind | 'automation'
  readonly blockId: string
  /** The owner's name: the customized device, or the block when it composes a new one. */
  readonly ownerName: string
  /** What the device feeds in the owner: field paths, item keys, the cap of a link. */
  readonly detail: string
  /** The device whose own configuration holds the usage (a remote); absent for a block. */
  readonly ownerDeviceId?: number
}

export function compositionUsageKey(usage: CompositionUsage): string {
  return `${usage.kind}:${usage.blockId}:${usage.cap}:${usage.fieldPaths.join(',')}`
}

export interface StoredComposition {
  readonly blockId: string
  readonly blockName: string
  readonly updatedAt: number
  readonly composition: Composition
}

export function compositionEntries(
  ref: CompositionSourceRef,
  stored: readonly StoredComposition[],
  catalog: CustomizeCatalog,
  ownerNameOf: (composition: Composition, blockName: string) => string,
): readonly UsedByEntry[] {
  return stored.flatMap((block) =>
    compositionUsages(ref, block.composition, block.blockId, catalog).map(
      (usage): UsedByEntry => ({
        key: compositionUsageKey(usage),
        kind: usage.kind,
        blockId: block.blockId,
        ownerName: ownerNameOf(block.composition, block.blockName),
        detail: usage.kind === 'cap-link' ? usage.cap : usage.fieldPaths.join(', '),
      }),
    ),
  )
}

export type CompositionRemovalPlan =
  | { readonly kind: 'gone' }
  | { readonly kind: 'delete' }
  | { readonly kind: 'update'; readonly composition: Composition }

/**
 * What removing the named usages writes, planned on the composition read AT
 * SAVE: the usages are recomputed from it and only the ones the operator named
 * (by key) go. A usage no longer there is `gone`, never written over.
 */
export function planCompositionRemoval(
  ref: CompositionSourceRef,
  composition: Composition,
  blockId: string,
  catalog: CustomizeCatalog,
  removedKeys: ReadonlySet<string>,
): CompositionRemovalPlan {
  const doomed = compositionUsages(ref, composition, blockId, catalog).filter((usage) =>
    removedKeys.has(compositionUsageKey(usage)),
  )
  if (doomed.length === 0) return { kind: 'gone' }
  const next = doomed.reduce<Composition>((acc, usage) => withoutUsage(acc, usage), composition)
  // An existing-device customization left with nothing is deleted; a composed device keeps its block.
  return next.features.length === 0 && next.target.kind === 'existing'
    ? { kind: 'delete' }
    : { kind: 'update', composition: next }
}

/** The kinds a removal can touch, for the specs. */
export function usedByKindOf(kind: CustomizeKind): kind is UsedByKind {
  return USED_BY_KINDS.some((k) => k === kind)
}
