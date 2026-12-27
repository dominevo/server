/**
 * What the body of a message says beside what the message draws (planning#1607). An opened
 * notification must never show the same rows twice, once as text and once drawn:
 *
 * | The body | Said while closed | Opened |
 * | --- | --- | --- |
 * | `list`: it only repeats the drawing | the first rows and the total | the drawing alone |
 * | `own`: words the drawing does not hold | the body | the body, then the drawing |
 * | `mixed`: the list among other words | the body | the body; nothing is drawn |
 *
 * A drawing that says what the text does not (why a device is skipped), or that is cut where the
 * text is not, is never dropped nor put in its place: it is `own`, and the two are shown together.
 */
import type { NcOutboxEntry } from './outbox.js'
import { templatePlaceholders } from './render-template.js'
import type { NcSystemEventSubject } from './rule-engine.js'
import type { NcTextCatalog } from './text-catalog.js'

export type NcBodyOverContent = 'list' | 'own' | 'mixed'

/** The placeholders that stand for the rows a message draws. */
const LISTS: ReadonlySet<string> = new Set([
  'list',
  'summaryText',
  'names',
  'skippedNames',
  'bypassedNames',
  'occupancySummary',
])

const LONE_PLACEHOLDER = /^\s*\{\{\s*[\w.-]+\s*\}\}\s*$/

/**
 * The catalog text of a system message: the sentence it was before it became a list, when the
 * operator worded that one and nobody has worded the list; else its own.
 */
export function systemBodyKey(
  texts: NcTextCatalog,
  { bodyKey, formerBodyKey }: Pick<NcSystemEventSubject, 'bodyKey' | 'formerBodyKey'>,
): string | undefined {
  if (formerBodyKey === undefined || !texts.isEdited(formerBodyKey)) return bodyKey
  return bodyKey !== undefined && texts.isEdited(bodyKey) ? bodyKey : formerBodyKey
}

/** The same choice for the title: a title the operator worded outlives the one that replaced it. */
export function systemTitleKey(
  texts: NcTextCatalog,
  { titleKey, formerTitleKey }: Pick<NcSystemEventSubject, 'titleKey' | 'formerTitleKey'>,
): string | undefined {
  if (formerTitleKey === undefined || !texts.isEdited(formerTitleKey)) return titleKey
  return titleKey !== undefined && texts.isEdited(titleKey) ? titleKey : formerTitleKey
}

/** `key` = the catalog text the row is worded with when nobody wrote a body for it. */
export function bodyOverContent(
  texts: NcTextCatalog,
  { payload }: Pick<NcOutboxEntry, 'payload'>,
  key: string,
): NcBodyOverContent {
  // Worded when it was queued: its template is always there, and is ours when the row says so.
  if (payload.delivery === 'timelapse' || payload.delivery === 'device-report')
    return payload.bodyRepeatsContent === true ? 'list' : 'own'
  const written = payload.template?.body
  const shipped = written === undefined && !texts.isEdited(key)
  const text = written ?? texts.raw(key) ?? ''
  const lists = templatePlaceholders(text).some((name) => LISTS.has(name))
  if (lists && LONE_PLACEHOLDER.test(text)) return 'list'
  // A shipped sentence about updates names the package, the node and the versions, and that a node
  // restarts: all of the list, and more.
  if (shipped && payload.subject.systemEvent?.updates !== undefined) return 'mixed'
  if (shipped && payload.bodyRepeatsContent === true) return 'list'
  if (!lists) return 'own'
  return payload.drawnBesideBody === true ? 'own' : 'mixed'
}
