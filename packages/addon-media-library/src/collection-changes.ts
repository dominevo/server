/**
 * What a new answer about a followed collection changes, with no I/O. A movie that is not in it any
 * more, or a collection that is not there, is believed only when a later answer says the same.
 */
import type { ProviderCollection } from './metadata.js'
import type { CollectionPartRow, CollectionRow } from './rows.js'

/** The second answer counts from this long after the first: the next hourly look, however late the first was. */
export const CONFIRM_AFTER_MS = 50 * 60 * 1000
const GONE = 'gone'

export interface CollectionChange {
  readonly row: CollectionRow
  /** The known parts, as they are from now on. */
  readonly parts: readonly CollectionPartRow[]
  /** Listed now and not known. */
  readonly added: ProviderCollection['parts']
}

type Pending = Pick<CollectionRow, 'pending' | 'pendingAt'>

/** `isSure`: the same was answered long enough ago. */
function confirm(row: CollectionRow, pending: string, at: number): Pending & { isSure: boolean } {
  if (row.pending !== pending || row.pendingAt === null) {
    return { pending, pendingAt: at, isSure: false }
  }
  return at - row.pendingAt >= CONFIRM_AFTER_MS
    ? { pending: null, pendingAt: null, isSure: true }
    : { pending, pendingAt: row.pendingAt, isSure: false }
}

/** Somebody's own from now on, in every collection that has it: nothing removes it but them. */
const kept = (part: CollectionPartRow): CollectionPartRow =>
  part.state === 'auto' ? { ...part, state: 'own' } : part

/** `answer` is `null` when there is no such collection. One without movies is no answer: do not ask with it. */
export function changeOf(
  row: CollectionRow,
  parts: readonly CollectionPartRow[],
  answer: ProviderCollection | null,
  at: number,
): CollectionChange {
  const answered = { ...row, failedAt: null }
  if (answer === null && row.goneAt !== null) {
    return { row: { ...answered, goneAt: at }, parts, added: [] }
  }
  if (answer === null) {
    const { isSure, ...pending } = confirm(row, GONE, at)
    // What was read stays dated by its own answer: this one had no list.
    return isSure
      ? { row: { ...answered, ...pending, goneAt: at }, parts: parts.map(kept), added: [] }
      : { row: { ...answered, ...pending }, parts, added: [] }
  }
  const listed = new Map(answer.parts.map((part) => [part.tmdbId, part]))
  const known = new Set(parts.map(({ tmdbId }) => tmdbId))
  const absent = parts.flatMap(({ tmdbId, leftAt }) =>
    leftAt === null && !listed.has(tmdbId) ? [tmdbId] : [],
  )
  const { isSure, ...pending } =
    absent.length === 0
      ? { pending: null, pendingAt: null, isSure: false }
      : confirm(row, absent.toSorted((a, b) => a - b).join(','), at)
  return {
    row: {
      ...answered,
      ...pending,
      name: answer.name,
      posterUrl: answer.poster ?? row.posterUrl,
      checkedAt: at,
      goneAt: null,
    },
    parts: parts.map((part) => {
      const now = listed.get(part.tmdbId)
      if (now === undefined)
        return isSure && part.leftAt === null ? { ...kept(part), leftAt: at } : part
      return {
        ...part,
        title: now.title,
        releaseDate: now.releaseDate,
        posterUrl: now.poster ?? part.posterUrl,
        leftAt: null,
      }
    }),
    added: answer.parts.filter(({ tmdbId }) => !known.has(tmdbId)),
  }
}
