/** The lines of the two link sections in the Customize table, and what a section hands it. */
import type { ReactNode } from 'react'
import type { TriggerRow } from './linked-triggers-model'
import type { LinkSide } from './link-sides'

/** A link as the table shows it: the stored row plus what the fleet knows of the device at the other end. */
export interface TriggerTableRow extends TriggerRow {
  /** The device the row is about: the source under "Triggered by", the commanded device under "Controls". */
  readonly otherDeviceId: number
  readonly name: string | null
  readonly detail: string | null
  readonly type: string | null
  /** What a two-state source does, in the vocabulary's words; null for any other source. */
  readonly stateText: string | null
  /** The other devices that fire the same automation; shown under "Controls". */
  readonly otherSources: number
}

export type TriggerNoticeTone = 'warning' | 'danger'

export type TriggerTableLine =
  | { readonly kind: 'triggerSection' }
  | { readonly kind: 'triggerEmpty' }
  | { readonly kind: 'controlSection' }
  | { readonly kind: 'controlEmpty' }
  | { readonly kind: 'triggerPending'; readonly side: LinkSide }
  | {
      readonly kind: 'triggerNotice'
      readonly side: LinkSide
      readonly message: string
      readonly tone: TriggerNoticeTone
    }
  | { readonly kind: 'triggerEntry'; readonly side: LinkSide; readonly row: TriggerTableRow }

const LINE_KINDS: Readonly<Record<TriggerTableLine['kind'], true>> = {
  triggerSection: true,
  triggerEmpty: true,
  controlSection: true,
  controlEmpty: true,
  triggerPending: true,
  triggerNotice: true,
  triggerEntry: true,
}

export function isTriggerLine(line: { readonly kind: string }): line is TriggerTableLine {
  return Object.hasOwn(LINE_KINDS, line.kind)
}

/** The header and "None" line of each side's section. */
export const SIDE_LINES: Readonly<
  Record<LinkSide, { readonly header: TriggerTableLine; readonly empty: TriggerTableLine }>
> = {
  target: { header: { kind: 'triggerSection' }, empty: { kind: 'triggerEmpty' } },
  source: { header: { kind: 'controlSection' }, empty: { kind: 'controlEmpty' } },
}

/** One link section: "Triggered by" or "Controls". */
export interface LinkSideState {
  /** Nothing while the device cannot be on this side and has no link there. */
  readonly lines: readonly TriggerTableLine[]
  /** The device can be on this side and its links are read: "+ Add" offers one. */
  readonly canAdd: boolean
  readonly busy: boolean
  readonly openAdd: () => void
  readonly openEdit: (row: TriggerTableRow) => void
  /** What the row's action reads as: the vocabulary label, or the action id when not offered. */
  readonly actionLabelOf: (row: TriggerTableRow) => string
  readonly setEnabled: (row: TriggerTableRow, enabled: boolean) => void
  /** Asks first, then drops the source from the draft. */
  readonly unlink: (row: TriggerTableRow) => void
  readonly dialog: ReactNode
}
