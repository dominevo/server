/**
 * The line a list or a summary owes a recipient who silenced some of its devices (D1352): how many
 * were left out, so a shorter list never reads as "the others are fine".
 */
import type { NotificationListSection } from '@dominevo/types'
import type { NcTextCatalog } from '../text-catalog.js'

export const NC_SILENCED_NOTE_KEY = 'summary.silenced-left-out'

/** The note, or `undefined` when nothing was left out. */
export function silencedNote(texts: NcTextCatalog, count: number | undefined): string | undefined {
  if (count === undefined || count <= 0) return undefined
  return texts.text({ key: NC_SILENCED_NOTE_KEY, count, vars: { count: String(count) } })
}

/** `text` with the note on a line of its own. */
export function withSilencedNote(
  texts: NcTextCatalog,
  text: string,
  count: number | undefined,
): string {
  const note = silencedNote(texts, count)
  return note === undefined || text.length === 0 ? text : `${text}\n${note}`
}

/** The note drawn: a remark under the rows, which no count of the list includes. */
export function silencedNoteSection(
  texts: NcTextCatalog,
  count: number | undefined,
): readonly NotificationListSection[] {
  const note = silencedNote(texts, count)
  return note === undefined ? [] : [{ rows: [{ title: note, tone: 'muted', remark: true }] }]
}
