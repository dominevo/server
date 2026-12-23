/**
 * Which declared index serves a page, and what is left to judge row by row.
 *
 * The inbox kind declares eight indexes, each `userId`, a few equality columns, `createdAt`. A page
 * names any subset of {groupId, unread, critical, hasMedia}: the planner takes the declared index
 * whose equality columns are the LARGEST subset of the request, and the rest (and the text search)
 * is applied to each row read. The order and the range are always the fire time.
 */
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import type { InboxFilters } from './inbox-cursor.js'
import type { InboxRow } from './inbox-row.js'

type EqualityField = 'groupId' | 'unread' | 'critical' | 'hasMedia'
const EQUALITY_FIELDS: readonly EqualityField[] = ['groupId', 'unread', 'critical', 'hasMedia']

/** The equality columns of every declared index (between `userId` and `createdAt`): one source of truth with the kind. */
function declaredEqualitySets(): readonly (readonly EqualityField[])[] {
  const sets: EqualityField[][] = []
  for (const index of ncDurableRecordKinds.inbox.declaration.indexes ?? []) {
    const middle = index.fields.slice(1, -1)
    const fields = middle.filter((f): f is EqualityField =>
      EQUALITY_FIELDS.some((known) => known === f),
    )
    if (fields.length === middle.length) sets.push(fields)
  }
  return sets
}

export interface InboxPlan {
  readonly equality: Readonly<Record<string, string | boolean>>
  readonly accepts: (row: InboxRow, foldedSearch: string | undefined) => boolean
}

export function planInboxQuery(filters: InboxFilters): InboxPlan {
  const asked = new Map<EqualityField, string | boolean>()
  if (filters.groupId !== undefined) asked.set('groupId', filters.groupId)
  if (filters.unread === true) asked.set('unread', true)
  if (filters.critical === true) asked.set('critical', true)
  if (filters.withMedia === true) asked.set('hasMedia', true)
  let best: readonly EqualityField[] = []
  for (const set of declaredEqualitySets()) {
    if (set.length > best.length && set.every((f) => asked.has(f))) best = set
  }
  const equality: Record<string, string | boolean> = {}
  for (const field of best) {
    const value = asked.get(field)
    if (value !== undefined) equality[field] = value
  }
  const residual = [...asked.keys()].filter((f) => !best.includes(f))
  return {
    equality,
    accepts: (row, foldedSearch) =>
      residual.every((field) => {
        switch (field) {
          case 'groupId':
            return row.groupId === filters.groupId
          case 'unread':
            return row.unread
          case 'critical':
            return row.critical
          case 'hasMedia':
            return row.hasMedia
        }
      }) &&
      (foldedSearch === undefined || row.search.includes(foldedSearch)),
  }
}
