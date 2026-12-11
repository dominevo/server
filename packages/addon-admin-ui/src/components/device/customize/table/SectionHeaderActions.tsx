/**
 * The Actions cell of a collection section's header line: the ONE Add every collection section
 * carries (planning#1132), empty or not, plus whatever the kind puts beside it.
 */
import type { ReactNode } from 'react'
import { SectionAddButton } from '../kinds/EmptyCollectionCell'
import type { CollectionDescriptor } from './collection-sections'
import type { SectionAdd } from './use-collections'

export interface SectionHeaderActionsProps {
  readonly collection: CollectionDescriptor
  /** Null: the section cannot take an entry now. */
  readonly add: SectionAdd | null
  /** A kind's own control beside the Add (the room suggestion of linked devices). */
  readonly extra?: ReactNode
}

export function SectionHeaderActions({
  collection,
  add,
  extra,
}: SectionHeaderActionsProps): ReactNode {
  if (add === null) return null
  return (
    <span className="flex items-center justify-end gap-1">
      {extra}
      <SectionAddButton onAdd={add.open} disabled={add.disabled} testId={collection.addTestId} />
    </span>
  )
}
