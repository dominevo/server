/** chat-words — the words of the list of past chats: its groups, who answered, when. Pure. */
import { answerText, type PastExchange } from '../chat-model.js'
import { type ChatText, sentence } from '../use-chat-text.js'
import type { ChatWho } from './chat-format.js'
import type { ChatSummary, SaveProblem } from './chat-store.js'
import type { Note } from '../chat-notes.js'

export type Day = 'today' | 'yesterday' | 'before'
export interface ChatGroup {
  readonly day: Day
  readonly chats: readonly ChatSummary[]
}

const DAYS: readonly Day[] = ['today', 'yesterday', 'before']

export function dayOf(atMs: number, nowMs: number): Day {
  const now = new Date(nowMs)
  // By the calendar: a day is not always 24 hours. A time ahead of this clock is of today.
  if (atMs >= new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) return 'today'
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime()
  return atMs >= yesterday ? 'yesterday' : 'before'
}

/** The groups that have a chat, each in the order given. */
export function groupChats(chats: readonly ChatSummary[], nowMs: number): readonly ChatGroup[] {
  return DAYS.map((day) => ({
    day,
    chats: chats.filter(({ updatedAt }) => dayOf(updatedAt, nowMs) === day),
  })).filter((group) => group.chats.length > 0)
}

function dateText(atMs: number, nowMs: number, locale: string): string {
  const at = new Date(atMs)
  const thisYear = at.getFullYear() === new Date(nowMs).getFullYear()
  return at.toLocaleDateString(locale, {
    day: 'numeric',
    month: 'long',
    ...(thisYear ? {} : { year: 'numeric' }),
  })
}

function whoText(text: ChatText, { who, service }: ChatWho, device: string): string {
  if (who === 'device') return sentence(device)
  if (who === 'hub') return text('chat.past.who.hub')
  return service ?? sentence(text('chat.home.online'))
}

export interface RowWords {
  readonly text: ChatText
  /** "this phone". */
  readonly device: string
  readonly nowMs: number
  readonly locale: string
}

/** "Your hub · 23:41". `alone`: outside its group, which says the day. */
export function chatDetail(
  { text, device, nowMs, locale }: RowWords,
  { who, updatedAt }: ChatSummary,
  alone: boolean,
): string {
  const day = dayOf(updatedAt, nowMs)
  const time = new Date(updatedAt).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  })
  const near = alone ? text(`chat.past.on.${day}`) : time
  const when = day === 'before' ? dateText(updatedAt, nowMs, locale) : near
  return who === null ? sentence(when) : `${whoText(text, who, device)} · ${when}`
}

/** What a chat is called in the list; its first message may have been only photos. */
export const chatName = (text: ChatText, { title }: Pick<ChatSummary, 'title'>): string =>
  title === '' ? text('chat.photo.title') : title

/** The whole chat, to be pasted elsewhere: who said what, the answers as they were written. */
export function chatAsText(text: ChatText, exchanges: readonly PastExchange[]): string {
  return exchanges
    .flatMap(({ question, photos, answer }) => {
      const words = answerText(answer)
      const shown =
        photos.length === 0 ? [] : [`[${text('chat.photo.count', { count: photos.length })}]`]
      const said = [...shown, ...(question === '' ? [] : [question])].join(' ')
      const asked = `${text('chat.past.you')}: ${said}`
      return words === '' ? [asked] : [asked, `${text('chat.answer')}: ${words}`]
    })
    .join('\n\n')
}

const PROBLEMS: Readonly<Record<SaveProblem, string>> = {
  full: 'chat.past.unsaved.full',
  'too-long': 'chat.past.unsaved.tooLong',
  'no-space': 'chat.past.unsaved.noSpace',
  failed: 'chat.past.unsaved.failed',
}
export const unsavedNote = (problem: SaveProblem): Note => ({
  key: PROBLEMS[problem],
  action: null,
})
