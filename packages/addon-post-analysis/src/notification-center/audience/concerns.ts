/**
 * What an outbox row is ABOUT, and who was found to be allowed it (planning#1589).
 *
 * An addon whose things not everybody may see provides `notification-audience`. A row of such an
 * addon (one it raised, or one a rule made of its event) carries the ids of its subject, and the
 * people the addon allowed are frozen on it at the send that judged it. Every reader of the row's
 * words (the inbox, the history) asks {@link mayReadRow} here.
 */
import { splitAddonEventKindId } from '@dominevo/types'
import type { NcIncomingEvent } from '../event-intake.js'
import type { NcOutboxEntry, NcOutboxPayload } from '../outbox.js'
import { raiseOf } from '../raise/raise-row.js'

/** One addon's part of a row: `ids` undefined = it stated none, empty = it stated what cannot be read. */
export interface NcAudienceConcern {
  readonly addonId: string
  readonly ids?: readonly string[]
}

type SystemEvent = NonNullable<NcOutboxPayload['subject']['systemEvent']>

/** The parts of a system event: a grouped summary carries those of every event it stands for. */
export function concernsOfSystemEvent(
  event: Pick<SystemEvent, 'addonEventKind' | 'subjectIds' | 'concerns'> | undefined,
): readonly NcAudienceConcern[] {
  if (event === undefined) return []
  if (event.concerns !== undefined) return event.concerns
  if (event.addonEventKind === undefined) return []
  // The id is the hub's own: the addon in it was stamped on the event's source, never read from it.
  const addonId = splitAddonEventKindId(event.addonEventKind)?.addonId
  if (addonId === undefined) return []
  return [{ addonId, ...(event.subjectIds !== undefined ? { ids: event.subjectIds } : {}) }]
}

type ConcernedRow = Pick<NcOutboxEntry, 'recordKind' | 'payload'>

export function audienceConcernsOf(entry: ConcernedRow): readonly NcAudienceConcern[] {
  const raise = raiseOf(entry)
  if (raise !== undefined) {
    return [
      {
        addonId: raise.addonId,
        ...(raise.subjectIds !== undefined ? { ids: raise.subjectIds } : {}),
      },
    ]
  }
  return concernsOfSystemEvent(entry.payload.subject.systemEvent)
}

/**
 * An event of an addon that must state its subject and did not: marked at the intake as "stated
 * nothing", like such a raise, so its rows are nobody's to read even when they end before a send.
 */
export function markUnstatedSubject(
  incoming: NcIncomingEvent,
  mustState: (addonId: string) => boolean,
): NcIncomingEvent {
  const { systemEvent } = incoming.subject
  if (systemEvent === undefined) return incoming
  const [concern] = concernsOfSystemEvent(systemEvent)
  if (concern === undefined || concern.ids !== undefined || !mustState(concern.addonId)) {
    return incoming
  }
  return {
    ...incoming,
    subject: { ...incoming.subject, systemEvent: { ...systemEvent, subjectIds: [] } },
  }
}

/** Whether a row's words are only for the people its addon allows. */
export function isAudienceBound(entry: ConcernedRow): boolean {
  return (
    entry.payload.audience !== undefined ||
    audienceConcernsOf(entry).some((concern) => concern.ids !== undefined)
  )
}

/** Whether this person may read the row's words. A bound row no send judged yet is nobody's. */
export function mayReadRow(entry: ConcernedRow, userId: string | undefined): boolean {
  if (!isAudienceBound(entry)) return true
  return userId !== undefined && entry.payload.audience?.includes(userId) === true
}

/** The event words that name the KIND and the addon, never the thing the event is about. */
const KIND_PARAMS: ReadonlySet<string> = new Set(['eventLabel', 'eventLabelKey', 'addonId'])

/**
 * The row for a reader the hub cannot name: that something was sent, by which rule and to which
 * target, with nothing that says what it was about.
 */
export function withoutSubjectWords(entry: NcOutboxEntry): NcOutboxEntry {
  if (!isAudienceBound(entry)) return entry
  const {
    raise: _raise,
    renderedTitle: _title,
    renderedBody: _body,
    template: _template,
    artifactIds: _artifactIds,
    attachments: _attachments,
    ...payload
  } = entry.payload
  const { systemEvent, label: _label, ...subject } = payload.subject
  return {
    ...entry,
    payload: {
      ...payload,
      subject: {
        ...subject,
        ...(systemEvent !== undefined ? { systemEvent: withoutEventWords(systemEvent) } : {}),
      },
    },
  }
}

function withoutEventWords(event: SystemEvent): SystemEvent {
  return {
    kind: event.kind,
    subject: event.subject,
    // A grouped summary's title is made of its members' words: it falls back to the rule's name.
    ...(event.concerns === undefined && event.titleKey !== undefined
      ? { titleKey: event.titleKey }
      : {}),
    textParams: Object.fromEntries(
      Object.entries(event.textParams ?? {}).filter(([key]) => KIND_PARAMS.has(key)),
    ),
    data: {},
  }
}
