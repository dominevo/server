/**
 * The pending edits of the "Triggered by" section. Nothing here talks to the
 * server: the section keeps one draft, shows the stored instances with the draft
 * applied, and writes the {@link draftOps} once, when the operator presses Save.
 * Discard is dropping the draft.
 */
import {
  type LinkedTriggerActionParams,
  linkedTriggerActionValues,
  type TemplateInstance,
} from '@dominevo/types'
import type { RowRemoval } from './linked-triggers-model'

/** Prefix of the block id a not-yet-saved trigger carries. */
const NEW_PREFIX = 'new:'

export interface TriggerDraft {
  /**
   * Stored instances the operator changed, with the change applied. Each keeps the `updatedAt`
   * of the read it was made from: a newer read never moves it, so a change made elsewhere
   * meanwhile is refused by the hub instead of overwritten.
   */
  readonly edited: ReadonlyMap<string, TemplateInstance>
  /** Stored instances the operator removed, with the stamp each had when removed. */
  readonly deleted: ReadonlyMap<string, number>
  /** Triggers the operator added; they have no stored block yet. */
  readonly added: readonly TemplateInstance[]
}

export const EMPTY_DRAFT: TriggerDraft = { edited: new Map(), deleted: new Map(), added: [] }

/** A write; one on a stored block carries the stamp its draft was made from. */
export type DraftOp =
  | { readonly kind: 'delete'; readonly blockId: string; readonly expectedUpdatedAt: number }
  | { readonly kind: 'update'; readonly instance: TemplateInstance }
  | {
      readonly kind: 'enable'
      readonly blockId: string
      readonly enabled: boolean
      readonly expectedUpdatedAt: number
    }
  | { readonly kind: 'create'; readonly instance: TemplateInstance }

/** A write that landed, and the stamp the block has after it; null when it leaves no stamp to use. */
export interface LandedOp {
  readonly op: DraftOp
  readonly updatedAt: number | null
}

function isNew(blockId: string): boolean {
  return blockId.startsWith(NEW_PREFIX)
}

/** The stored instances with the draft applied: what the section shows. */
export function workingInstances(
  stored: readonly TemplateInstance[],
  draft: TriggerDraft,
): readonly TemplateInstance[] {
  return [
    ...stored
      .filter((i) => !draft.deleted.has(i.blockId))
      .map((i) => draft.edited.get(i.blockId) ?? i),
    ...draft.added,
  ]
}

/** Replace one working instance (stored or added) by its edited form. */
function withInstance(draft: TriggerDraft, instance: TemplateInstance): TriggerDraft {
  return isNew(instance.blockId)
    ? {
        ...draft,
        added: draft.added.map((a) => (a.blockId === instance.blockId ? instance : a)),
      }
    : { ...draft, edited: new Map(draft.edited).set(instance.blockId, instance) }
}

export function withParams(
  draft: TriggerDraft,
  instance: TemplateInstance,
  params: LinkedTriggerActionParams,
): TriggerDraft {
  return withInstance(draft, { ...instance, values: linkedTriggerActionValues(params) })
}

export function withEnabled(
  draft: TriggerDraft,
  instance: TemplateInstance,
  enabled: boolean,
): TriggerDraft {
  return withInstance(draft, { ...instance, enabled })
}

/** A removal that empties the automation deletes it (an added one just disappears). */
export function withRemoval(
  draft: TriggerDraft,
  instance: TemplateInstance,
  removal: RowRemoval,
): TriggerDraft {
  if (removal.kind === 'update') return withParams(draft, instance, removal.params)
  if (isNew(instance.blockId)) {
    return { ...draft, added: draft.added.filter((a) => a.blockId !== instance.blockId) }
  }
  const edited = new Map(draft.edited)
  edited.delete(instance.blockId)
  return {
    ...draft,
    edited,
    deleted: new Map(draft.deleted).set(instance.blockId, instance.updatedAt),
  }
}

/** A trigger the operator added: no stored block until Save. */
export function withAdded(
  draft: TriggerDraft,
  added: Omit<TemplateInstance, 'blockId'>,
): TriggerDraft {
  const blockId = `${NEW_PREFIX}${String(draft.added.length)}-${String(Date.now())}`
  return { ...draft, added: [...draft.added, { ...added, blockId }] }
}

/** What Save writes: deletes, then changes to stored blocks, then creations. */
export function draftOps(
  stored: readonly TemplateInstance[],
  draft: TriggerDraft,
): readonly DraftOp[] {
  const ops: DraftOp[] = [...draft.deleted].map(
    ([blockId, expectedUpdatedAt]): DraftOp => ({ kind: 'delete', blockId, expectedUpdatedAt }),
  )
  for (const instance of stored) {
    const edit = draft.edited.get(instance.blockId)
    if (edit === undefined || draft.deleted.has(instance.blockId)) continue
    if (JSON.stringify(edit.values) !== JSON.stringify(instance.values)) {
      ops.push({ kind: 'update', instance: edit })
    }
    if (edit.enabled !== instance.enabled) {
      ops.push({
        kind: 'enable',
        blockId: instance.blockId,
        enabled: edit.enabled,
        expectedUpdatedAt: edit.updatedAt,
      })
    }
  }
  for (const instance of draft.added) ops.push({ kind: 'create', instance })
  return ops
}

/**
 * The draft after a save that stopped half way: without the deletes and creations that landed,
 * and with a changed block's remaining edits on the stamp our own write gave it. A block whose
 * write was refused keeps its stamp, so pressing Save again is refused again.
 */
export function withoutLanded(draft: TriggerDraft, landed: readonly LandedOp[]): TriggerDraft {
  const ops = landed.map(({ op }) => op)
  const deleted = new Set(ops.flatMap((op) => (op.kind === 'delete' ? [op.blockId] : [])))
  const created = new Set(ops.flatMap((op) => (op.kind === 'create' ? [op.instance.blockId] : [])))
  const stamps = new Map(
    landed.flatMap(({ op, updatedAt }): (readonly [string, number])[] => {
      if (updatedAt === null || op.kind === 'create' || op.kind === 'delete') return []
      return [[op.kind === 'update' ? op.instance.blockId : op.blockId, updatedAt]]
    }),
  )
  return {
    ...draft,
    edited: new Map(
      [...draft.edited].map(([id, i]) => [id, { ...i, updatedAt: stamps.get(id) ?? i.updatedAt }]),
    ),
    deleted: new Map([...draft.deleted].filter(([id]) => !deleted.has(id))),
    added: draft.added.filter((i) => !created.has(i.blockId)),
  }
}
