/**
 * What the body of a message says beside what the message draws (planning#1607). An opened
 * notification must never show the same rows twice, once as text and once drawn:
 *
 * | The body | Said while closed | Opened |
 * | --- | --- | --- |
 * | `list`: it only repeats the drawing | the first rows and the total | the drawing alone |
 * | `own`: words the drawing does not hold | the body | the body, then the drawing |
 * | `mixed`: the list among other words | the body | the body; nothing is drawn |
 */
import type { NcOutboxEntry } from './outbox.js'
import { templatePlaceholders } from './render-template.js'
import type { NcTextCatalog } from './text-catalog.js'

export type NcBodyOverContent = 'list' | 'own' | 'mixed'

/** The placeholders that stand for the rows a message draws. */
const LISTS: ReadonlySet<string> = new Set([
  'list',
  'summaryText',
  'names',
  'skippedNames',
  'bypassedNames',
])

const LONE_PLACEHOLDER = /^\s*\{\{\s*[\w.-]+\s*\}\}\s*$/

/** `key` = the catalog text the row is worded with when nobody wrote a body for it. */
export function bodyOverContent(
  texts: NcTextCatalog,
  { payload }: Pick<NcOutboxEntry, 'payload'>,
  key: string,
): NcBodyOverContent {
  const written = payload.template?.body
  const shipped = written === undefined && !texts.isEdited(key)
  if (shipped && payload.bodyRepeatsContent === true) return 'list'
  const text = written ?? texts.raw(key) ?? ''
  if (templatePlaceholders(text).some((name) => LISTS.has(name))) {
    return LONE_PLACEHOLDER.test(text) ? 'list' : 'mixed'
  }
  // A shipped sentence about updates names the package, the node and the versions: all of the list.
  return shipped && payload.subject.systemEvent?.updates !== undefined ? 'mixed' : 'own'
}
