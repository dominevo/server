/**
 * chat-notes — what the app says when an answer is not there, and the one step the person can take. Pure: catalogue
 * keys and slots, no text and no colour. Nothing is asked again by itself: `retry` is a button.
 */
import type { AiFailure, AiUnavailableReason, KitTextVars } from '@dominevo/viewer-kit'
import type { Answerer } from './chat-answerer.js'
import type { ChatNotice } from './chat-model.js'

export type NoteAction = 'retry' | 'settings'

export interface Note {
  readonly key: string
  readonly vars?: KitTextVars
  /** The next step in words. */
  readonly nextKey?: string
  readonly action: NoteAction | null
}

const MINUTE_MS = 60_000

/** When one may ask again: a time of the clock, with the day when it is not today. */
export function limitNote(retryAt: number | null, now: number, locale: string): Note {
  const action = 'retry'
  if (retryAt === null) return { key: 'chat.limit.later', action }
  if (retryAt <= now) return { key: 'chat.limit.now', action }
  if (retryAt - now < MINUTE_MS) return { key: 'chat.limit.soon', action }
  // The clock shows whole minutes: rounded up, or the time shown would still be too early.
  const at = new Date(Math.ceil(retryAt / MINUTE_MS) * MINUTE_MS)
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (at.toDateString() === new Date(now).toDateString())
    return { key: 'chat.limit.at', vars: { time }, action }
  const day = at.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })
  return { key: 'chat.limit.on', vars: { day, time }, action }
}

/** Where the settings of the assistant can change the answer. */
const BY_SETTINGS: ReadonlySet<AiUnavailableReason> = new Set([
  'device-not-eligible',
  'language-not-supported',
  'excluded-by-choice',
  'switched-off',
])
/** What may pass by itself: worth asking again. The others change only when somebody does something. */
const BY_RETRY: ReadonlySet<AiUnavailableReason> = new Set([
  'hub-unreachable',
  'hub-session-renewing',
])

/** `onWeb`: a browser has no model of its own, so nothing is said about it. */
export function unavailableNote(reason: AiUnavailableReason, onWeb: boolean): Note {
  // The chat has no photos; a host that says so anyway is told as the plain "nobody can".
  const told = reason === 'images-not-supported' ? 'not-supported' : reason
  const key = `chat.none.${told}`
  const web = onWeb && told === 'hub-not-configured' ? '.web' : ''
  return {
    key: `${key}${web}`,
    nextKey: `${key}.next`,
    action: BY_SETTINGS.has(told) ? 'settings' : BY_RETRY.has(told) ? 'retry' : null,
  }
}

export interface FailedRun {
  readonly failure: AiFailure
  readonly retryAt: number | null
  /** Some words had arrived. */
  readonly partial: boolean
}

export function failureNote(
  { failure, retryAt, partial }: FailedRun,
  now: number,
  locale: string,
  onWeb: boolean,
): Note {
  switch (failure.status) {
    case 'refused':
      return { key: 'chat.failed.refused', action: null }
    case 'too-long':
      return { key: 'chat.failed.tooLong', action: null }
    case 'limit-reached':
      return limitNote(retryAt, now, locale)
    case 'consent-needed':
      return { key: 'chat.failed.consent', action: 'retry' }
    case 'busy':
      return { key: 'chat.failed.busy', action: 'retry' }
    case 'unavailable':
      if (failure.reason === 'hub-unreachable')
        return { key: partial ? 'chat.failed.lost' : 'chat.failed.lostEmpty', action: 'retry' }
      if (failure.reason === 'hub-session-renewing')
        return { key: 'chat.failed.session', action: 'retry' }
      return unavailableNote(failure.reason, onWeb)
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
export function nobodyNote(answerer: Answerer, onWeb: boolean): Note | null {
  switch (answerer.kind) {
    case 'ready':
      return null
    case 'checking':
      return UNKNOWN_NOTE
    case 'preparing':
      return PREPARING_NOTE
    case 'none':
      return unavailableNote(answerer.reason, onWeb)
  }
}

/** Why a message was not sent; `null` once the reason has passed. */
export function noticeNote(notice: ChatNotice, answerer: Answerer, onWeb: boolean): Note | null {
  if (notice.kind === 'nobody') return nobodyNote(answerer, onWeb)
  if (notice.kind === 'consent') return { key: 'chat.notice.consent', action: null }
  if (notice.maxChars === null) return { key: 'chat.notice.tooLongFor', action: null }
  return { key: 'chat.notice.tooLong', vars: { max: notice.maxChars }, action: null }
}
