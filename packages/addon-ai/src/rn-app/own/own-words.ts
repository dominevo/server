/** own-words — what is said of an account of the person (planning#1699). Pure: a time is said only where the hub gave it. */
import type { Note } from '../chat-notes.js'
import type { PassedOver } from '../home-looks.js'
import type { ChatText } from '../use-chat-text.js'
import {
  type OwnAccount,
  type OwnAccounts,
  type OwnRefusal,
  type OwnTrouble,
  stateNow,
} from './own-accounts.js'

/** What the words need besides the catalogue. */
export interface WordsNow {
  readonly text: ChatText
  readonly now: number
  readonly locale: string
}

const DAY_NAMES = ['yesterday', 'today', 'tomorrow'] as const

/** "today at 09:12", or with the day when it is not next to this one. */
export function whenText({ text, now, locale }: WordsNow, atMs: number): string {
  const at = new Date(atMs)
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  const today = new Date(now)
  // By the calendar: a day is not always 24 hours.
  const near = DAY_NAMES.find(
    (_name, index) =>
      new Date(
        today.getFullYear(),
        today.getMonth(),
        today.getDate() + index - 1,
      ).toDateString() === at.toDateString(),
  )
  if (near !== undefined) return text(`chat.own.when.${near}`, { time })
  const day = at.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })
  return text('chat.own.when.on', { day, time })
}

/** "A, B and C". */
export function listText(text: ChatText, names: readonly string[]): string {
  const last = names.at(-1) ?? ''
  if (names.length < 2) return last
  return text('chat.own.and', { list: names.slice(0, -1).join(', '), last })
}

export type Tone = 'plain' | 'bad' | 'wait'
export interface Said {
  readonly words: string
  readonly tone: Tone
}

/** The line under its name, in the list. */
export function accountLine(said: WordsNow, account: OwnAccount): Said {
  const { text, now } = said
  switch (stateNow(account, now)) {
    case 'works': {
      const count = account.models.filter(({ picked }) => picked).length
      return { words: text('chat.own.works.models', { count }), tone: 'plain' }
    }
    case 'key-refused':
      return { words: text('chat.own.refused.line'), tone: 'bad' }
    case 'quota-over':
      return {
        words:
          account.until === null
            ? text('chat.own.quota.line')
            : text('chat.own.quota.line.until', { when: whenText(said, account.until) }),
        tone: 'wait',
      }
    case 'unknown':
      return { words: text('chat.own.unknown'), tone: 'plain' }
  }
}

/** How it stands, on its own page: a name, and a line that may be empty. */
export function accountStatus(
  said: WordsNow,
  account: OwnAccount,
): { readonly title: string; readonly detail: string } {
  const { text, now } = said
  const { since, until, lastAnswerAt } = account
  const line = (key: string, atMs: number | null): string =>
    atMs === null ? '' : text(key, { when: whenText(said, atMs) })
  switch (stateNow(account, now)) {
    case 'works':
      return {
        title: text('chat.own.works'),
        detail: line('chat.own.works.last', lastAnswerAt),
      }
    case 'key-refused':
      return { title: text('chat.own.refused'), detail: line('chat.own.refused.at', since) }
    case 'quota-over':
      return { title: text('chat.own.quota'), detail: line('chat.own.quota.until', until) }
    case 'unknown':
      return {
        title: text('chat.own.unknown'),
        detail: line('chat.own.works.last', lastAnswerAt),
      }
  }
}

/** What happened, and what the person can do. Who answers meanwhile is said only where somebody does. */
export function adviceLines(
  said: WordsNow,
  account: OwnAccount,
  ownFirst: boolean,
): readonly [string, string] | null {
  const { text, now } = said
  const { company, until } = account
  const state = stateNow(account, now)
  if (state !== 'key-refused' && state !== 'quota-over') return null
  const meanwhile = ownFirst ? ` ${text('chat.own.meanwhile')}` : ''
  if (state === 'key-refused')
    return [
      text('chat.own.refused.why', { company }),
      `${text('chat.own.refused.next', { company })}${meanwhile}`,
    ]
  return [
    until === null
      ? text('chat.own.quota.why', { company })
      : text('chat.own.quota.why.until', { company, when: whenText(said, until) }),
    `${text('chat.own.quota.next', { company })}${meanwhile}`,
  ]
}

/** Why the key typed was not taken. */
export const refusalText = (
  text: ChatText,
  why: OwnRefusal,
  { name, company }: Pick<OwnAccount, 'name' | 'company'>,
): string => text(`chat.own.no.${why}`, { name, company })

/** The same after a try of the key that is saved, which stays whatever the answer is. */
const RETRY_WORDS: Readonly<Record<OwnRefusal, string>> = {
  'key-refused': 'chat.own.refused.line',
  'quota-over': 'chat.own.quota.why',
  'not-reached': 'chat.own.retry.not-reached',
  locked: 'chat.own.retry.locked',
  'too-many': 'chat.own.no.too-many',
  'not-allowed': 'chat.own.no.not-allowed',
  'already-there': 'chat.own.no.already-there',
  gone: 'chat.own.no.gone',
  unheard: 'chat.own.no.unheard',
}
export const retryText = (
  text: ChatText,
  why: OwnRefusal,
  { name, company }: Pick<OwnAccount, 'name' | 'company'>,
): string => text(RETRY_WORDS[why], { name, company })

/** Under the accounts, when none of them can be used. */
export const stoppedNote = (text: ChatText, own: OwnAccounts): string =>
  text(
    `chat.own.note.${own.mayUse ? 'off' : 'notForYou'}${own.accounts.length === 0 ? 'None' : ''}`,
  )

/** In a chat: why the model it was given cannot answer. */
export function troubleNote(
  said: WordsNow,
  trouble: OwnTrouble,
  model: string,
  canPick: boolean,
): Note {
  const other = canPick ? 'who' : 'settings'
  if ('name' in trouble) {
    const key = `chat.own.chat.${trouble.kind}`
    return {
      key,
      vars: { name: trouble.name, model },
      nextKey: 'chat.own.chat.other',
      action: other,
    }
  }
  const { account, kind } = trouble
  const timed = kind === 'quota-over' && account.until !== null
  return {
    key: `chat.own.chat.${kind}${timed ? '.until' : ''}`,
    vars: {
      name: account.name,
      model,
      ...(account.until === null ? {} : { when: whenText(said, account.until) }),
    },
    nextKey: `chat.own.chat.${kind}.next`,
    action: 'account',
    also: other,
  }
}

const PASSED_REASONS: ReadonlySet<string> = new Set(['key-refused', 'quota-over'])

/** Under an answer that somebody else gave. A reason this build does not know is not guessed. */
export function passedOverText(text: ChatText, { name, reason }: PassedOver): string {
  return text(`chat.own.passed.${PASSED_REASONS.has(reason) ? reason : 'other'}`, { name })
}
