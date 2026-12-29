/**
 * chat-notes — what the app says when an answer is not there, and the one step the person can take. Pure: catalogue
 * keys and slots, no text and no colour. Nothing is asked again by itself: `retry` is a button.
 */
import type { AiFailure, AiUnavailableReason, KitTextVars } from '@dominevo/viewer-kit'
import type { Answerer } from './chat-answerer.js'
import type { ReachedLimit } from './chat-limit.js'
import type { ChatNotice, KeptEnd, UnreadPhoto } from './chat-model.js'
import { MOST_PHOTOS } from './photo-kit.js'

/** `who`: another model for this chat. `account`: the person's own account behind the one it has. */
export type NoteAction = 'retry' | 'settings' | 'who' | 'account'

export interface Note {
  readonly key: string
  readonly vars?: KitTextVars
  /** The next step in words. */
  readonly nextKey?: string
  readonly action: NoteAction | null
  /** Another way out, beside it. */
  readonly also?: NoteAction
}

/** Which limit was reached, and when it starts again: a time of the clock here, with the day when it is not today. */
export function limitNote(limit: ReachedLimit, now: number, locale: string): Note {
  const action = 'retry'
  if (limit.kind === 'unknown') return { key: 'chat.limit.later', action }
  if (limit.passesAt <= now) return { key: 'chat.limit.now', action }
  if (limit.kind === 'minute') return { key: 'chat.limit.minute', action }
  const at = new Date(limit.startsAgainAt)
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (at.toDateString() === new Date(now).toDateString())
    return { key: 'chat.limit.day.at', vars: { time }, action }
  const day = at.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })
  return { key: 'chat.limit.day.on', vars: { day, time }, action }
}

/** Where the settings of the assistant can change the answer. */
const BY_SETTINGS: ReadonlySet<AiUnavailableReason> = new Set([
  'device-not-eligible',
  'language-not-supported',
  'excluded-by-choice',
  'switched-off',
  'not-supported',
])
/** What the hub has not for this person: where the device may have a model of its own, the choice can change it. */
const BY_CHOICE: ReadonlySet<AiUnavailableReason> = new Set([
  'hub-not-configured',
  'hub-not-permitted',
])
/** What may pass by itself: worth asking again. The others change only when somebody does something. */
const BY_RETRY: ReadonlySet<AiUnavailableReason> = new Set([
  'hub-unreachable',
  'hub-session-renewing',
  'model-preparing',
])

/** What another model for this chat changes. */
const BY_PICK: ReadonlySet<AiUnavailableReason> = new Set([
  'model-not-available',
  'images-not-supported',
])

/** Where a note is read. */
export interface NotePlace {
  /** A browser has no model of its own, and always the app of its hub: there is nothing to update. */
  readonly onWeb: boolean
  /** The list of who answers can be opened: not on an older viewer. */
  readonly canPick: boolean
}

function actionOn(reason: AiUnavailableReason, { onWeb, canPick }: NotePlace): NoteAction | null {
  if (BY_PICK.has(reason)) return canPick ? 'who' : 'settings'
  if (BY_SETTINGS.has(reason) || (!onWeb && BY_CHOICE.has(reason))) return 'settings'
  return BY_RETRY.has(reason) ? 'retry' : null
}

/** What the next step is called where it is not the same everywhere. */
function nextOf(reason: AiUnavailableReason, { onWeb, canPick }: NotePlace): string {
  if (reason === 'not-supported' && onWeb) return '.web'
  return BY_PICK.has(reason) && !canPick ? '.settings' : ''
}

export function unavailableNote(reason: AiUnavailableReason, place: NotePlace): Note {
  const key = `chat.none.${reason}`
  return { key, nextKey: `${key}.next${nextOf(reason, place)}`, action: actionOn(reason, place) }
}

export interface FailedRun {
  readonly failure: AiFailure
  readonly limit: ReachedLimit | null
  readonly photo?: UnreadPhoto | undefined
  /** Some words had arrived. */
  readonly partial: boolean
}

/** Which photo, by its place: alone in its message it needs no number. */
function photoNote({ n, count, last }: UnreadPhoto): Note {
  const key = `chat.failed.photo${last ? '' : '.before'}${count === 1 ? '' : '.of'}`
  return { key, vars: { n, total: count }, nextKey: 'chat.failed.photo.next', action: 'retry' }
}

export function failureNote(
  { failure, limit, partial, photo }: FailedRun,
  now: number,
  locale: string,
  place: NotePlace,
): Note {
  if (photo !== undefined) return photoNote(photo)
  switch (failure.status) {
    case 'refused':
      return { key: 'chat.failed.refused', action: null }
    case 'too-long':
      return { key: 'chat.failed.tooLong', action: null }
    case 'limit-reached':
      return limitNote(limit ?? { kind: 'unknown' }, now, locale)
    case 'consent-needed':
      return { key: 'chat.failed.consent', action: 'retry' }
    case 'busy':
      return { key: 'chat.failed.busy', action: 'retry' }
    case 'unavailable':
      if (failure.reason === 'hub-unreachable')
        return { key: partial ? 'chat.failed.lost' : 'chat.failed.lostEmpty', action: 'retry' }
      if (failure.reason === 'hub-session-renewing')
        return { key: 'chat.failed.session', action: 'retry' }
      return unavailableNote(failure.reason, place)
    default:
      return { key: partial ? 'chat.failed.errorPart' : 'chat.failed.error', action: 'retry' }
  }
}

export const UNKNOWN_NOTE: Note = {
  key: 'chat.unknown',
  nextKey: 'chat.unknownNext',
  action: 'retry',
}
export const PREPARING_NOTE: Note = { key: 'chat.preparing', action: null }

/** Why nothing can be sent now, or `null` when somebody can answer. */
export function nobodyNote(answerer: Answerer, place: NotePlace): Note | null {
  switch (answerer.kind) {
    case 'ready':
      return null
    case 'checking':
      return UNKNOWN_NOTE
    case 'preparing':
      return PREPARING_NOTE
    case 'none':
      return unavailableNote(answerer.reason, place)
  }
}

/** Why the answer asked again did not come: the one before is still there. */
function keptNote(end: KeptEnd, now: number, locale: string, place: NotePlace): Note {
  if (end.kind === 'stopped') return { key: 'chat.stopped', action: null }
  return failureNote({ ...end, partial: false }, now, locale, place)
}

/** Why a message was not sent, or not answered again; `null` once the reason has passed. */
export function noticeNote(
  notice: ChatNotice,
  answerer: Answerer,
  now: number,
  locale: string,
  place: NotePlace,
): Note | null {
  if (notice.kind === 'nobody') return nobodyNote(answerer, place)
  if (notice.kind === 'kept') return keptNote(notice.end, now, locale, place)
  if (notice.kind === 'photo')
    return { key: `chat.photo.${notice.problem}`, vars: { max: MOST_PHOTOS }, action: null }
  if (notice.kind === 'consent') return { key: 'chat.notice.consent', action: null }
  if (notice.maxChars === null) return { key: 'chat.notice.tooLongFor', action: null }
  return { key: 'chat.notice.tooLong', vars: { max: notice.maxChars }, action: null }
}
