import { ReorderHandle, type ReorderId, type ReorderList } from '@dominevo/ui-library'
import type { ReactNode } from 'react'

/**
 * The first thing in a linked row's name cell. A row the operator can order carries the handle;
 * a row that stays where it is (the camera's own accessories, a stored opt-in nobody links)
 * carries an empty cell of the same width, so the names line up. With fewer than two rows to
 * order (or no list: the table is filtered) there is nothing to order and no handle at all.
 */
export function LinkedRowHandle<Id extends ReorderId>({
  reorder,
  id,
  name,
  fixed,
}: {
  readonly reorder: ReorderList<Id> | null | undefined
  readonly id: Id
  readonly name: string
  /** The row is not part of the order. */
  readonly fixed: boolean
}): ReactNode {
  if (reorder === null || reorder === undefined || reorder.ids.length < 2) return null
  if (fixed) return <span className="h-7 w-7 shrink-0" aria-hidden />
  return <ReorderHandle list={reorder} id={id} name={name} />
}
