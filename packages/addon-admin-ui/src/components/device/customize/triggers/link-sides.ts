/**
 * A linked trigger has two sides (D1251): the device it commands, whose
 * Customize tab lists it under "Triggered by", and each device whose event fires
 * it, whose tab lists it under "Controls". One draft holds the edits of both;
 * this module says which stored automations each side shows and which side
 * writes a changed one. An automation is written by ONE side, so one Save never
 * writes the same block from two reads.
 */
import {
  type LinkedTriggerActionParams,
  linkedTriggerActionParamsOf,
  type TemplateInstance,
} from '@dominevo/types'
import { sourceDeviceIds, type TriggerRowsRead, triggerRows } from './linked-triggers-model'
import { type DraftOp, draftOps, type TriggerDraft, workingInstances } from './trigger-draft'

/** `target`: this device is commanded ("Triggered by"). `source`: it commands ("Controls"). */
export type LinkSide = 'target' | 'source'

export type LinkDialogKey =
  | { readonly side: LinkSide; readonly kind: 'add' }
  | { readonly side: LinkSide; readonly kind: 'edit'; readonly rowKey: string }

const DIALOG_PREFIX: Readonly<Record<LinkSide, string>> = { target: 'trigger', source: 'control' }
const SIDES: readonly LinkSide[] = ['target', 'source']

/** The `?dlg=` value of an open dialog; the table's other dialogs answer null. */
export function parseLinkDialogKey(value: string | null): LinkDialogKey | null {
  if (value === null) return null
  for (const side of SIDES) {
    const prefix = DIALOG_PREFIX[side]
    if (value === `${prefix}:add`) return { side, kind: 'add' }
    if (value.startsWith(`${prefix}:edit:`)) {
      return { side, kind: 'edit', rowKey: value.slice(`${prefix}:edit:`.length) }
    }
  }
  return null
}

export function linkDialogValue(key: LinkDialogKey): string {
  const prefix = DIALOG_PREFIX[key.side]
  return key.kind === 'add' ? `${prefix}:add` : `${prefix}:edit:${key.rowKey}`
}

export interface LinkReads {
  readonly deviceId: number
  /** The automations that command the device, as the hub filters them; undefined while unanswered. */
  readonly commanding: readonly TemplateInstance[] | undefined
  /** Every linked trigger; undefined while unanswered. */
  readonly all: readonly TemplateInstance[] | undefined
}

/** Both reads as one list, one entry per automation: the newer read of a block wins. */
export function storedLinks(reads: LinkReads): readonly TemplateInstance[] {
  const byId = new Map<string, TemplateInstance>()
  for (const instance of [...(reads.commanding ?? []), ...(reads.all ?? [])]) {
    const known = byId.get(instance.blockId)
    if (known === undefined || instance.updatedAt > known.updatedAt) {
      byId.set(instance.blockId, instance)
    }
  }
  return [...byId.values()]
}

function commands(instance: TemplateInstance, deviceId: number): boolean {
  return linkedTriggerActionParamsOf(instance.values)?.targetDeviceId === deviceId
}

/** The side that writes an automation: "Triggered by" when it commands this device, else "Controls". */
export function writerSideOf(reads: LinkReads, draft: TriggerDraft, blockId: string): LinkSide {
  if (reads.commanding?.some((i) => i.blockId === blockId) === true) return 'target'
  const known = [...storedLinks(reads), ...draft.added].find((i) => i.blockId === blockId)
  return known !== undefined && commands(known, reads.deviceId) ? 'target' : 'source'
}

/** The rows of one side with the draft applied; null while its read has not answered. */
export function sideRows(
  reads: LinkReads,
  draft: TriggerDraft,
  side: LinkSide,
): TriggerRowsRead | null {
  const { deviceId, commanding, all } = reads
  if ((side === 'target' ? commanding : all) === undefined) return null
  const working = workingInstances(storedLinks(reads), draft)
  if (side === 'target') {
    // An automation whose values cannot be read is this device's when the hub's filter says so.
    const listed = new Set((commanding ?? []).map((i) => i.blockId))
    return triggerRows(
      working.filter((i) =>
        linkedTriggerActionParamsOf(i.values) === null
          ? listed.has(i.blockId)
          : commands(i, deviceId),
      ),
    )
  }
  return {
    rows: triggerRows(working).rows.filter((row) => row.deviceId === deviceId),
    unreadable: [],
  }
}

function blockIdOf(op: DraftOp): string {
  return op.kind === 'delete' || op.kind === 'enable' ? op.blockId : op.instance.blockId
}

/** What one side's Save writes. */
export function sideOps(reads: LinkReads, draft: TriggerDraft, side: LinkSide): readonly DraftOp[] {
  return draftOps(storedLinks(reads), draft).filter(
    (op) => writerSideOf(reads, draft, blockIdOf(op)) === side,
  )
}

/** The draft without what one side writes: that side saved it, or dropped it. */
export function withoutSide(reads: LinkReads, draft: TriggerDraft, side: LinkSide): TriggerDraft {
  const kept = (blockId: string): boolean => writerSideOf(reads, draft, blockId) !== side
  return {
    edited: new Map([...draft.edited].filter(([blockId]) => kept(blockId))),
    deleted: new Map([...draft.deleted].filter(([blockId]) => kept(blockId))),
    added: draft.added.filter((i) => kept(i.blockId)),
  }
}

/** How many devices fire the automation: with more than one, its action and condition are shared. */
export function sourceCountOf(params: LinkedTriggerActionParams): number {
  return new Set(params.sources.flatMap(sourceDeviceIds)).size
}
