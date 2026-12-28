/**
 * chat-search — finds chats by their title, then by what is written in them, on this phone (planning#1665). Pure but for
 * the reading, which is the caller's. Case and accents do not count.
 */
import type { PastExchange } from '../chat-model.js'
import { answerText } from '../chat-model.js'
import { type Block, parseBlocks } from '../markup/blocks.js'
import { parseInline, plainText } from '../markup/inline.js'
import { cellText } from '../markup/table.js'
import type { PastChat } from './chat-format.js'
import type { ChatSummary } from './chat-store.js'

/** The most chats, and characters, whose texts are read for one search: the newest first. */
export const SEARCHED_CHATS = 200
export const SEARCHED_CHARS = 15 * 1024 * 1024

const BEFORE = 18
const AFTER = 60

/** Where the words looked for are in a text: `text.slice(from, to)`. */
export interface Marked {
  readonly text: string
  readonly from: number
  readonly to: number
}

export interface FoundChat {
  readonly chat: ChatSummary
  /** `null`: the title does not have the words. */
  readonly title: Marked | null
  /** The first place in the texts; `null` when the title was enough. */
  readonly passage: Marked | null
}

const plainChar = (char: string): string =>
  char.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** The first place of `words` in `text`, or `null`. */
export function findWords(text: string, words: string): Marked | null {
  const wanted = Array.from(words.replace(/\s+/g, ' ').trim(), plainChar).join('')
  if (wanted === '') return null
  // Most texts do not have them: looked at whole before each letter is given its place.
  if (!Array.from(text, plainChar).join('').includes(wanted)) return null
  const places: number[] = []
  let plain = ''
  let at = 0
  for (const char of text) {
    const folded = plainChar(char)
    for (let index = 0; index < folded.length; index += 1) places.push(at)
    plain += folded
    at += char.length
  }
  const start = plain.indexOf(wanted)
  const from = places[start]
  if (from === undefined) return null
  // Up to the next letter: the accents written after one are part of it.
  const to = places.find((place, index) => index >= start + wanted.length && place > from) ?? at
  return { text, from, to }
}

/** The line around it, cut at whole words. */
export function passageOf({ text, from, to }: Marked): Marked {
  const head = text.slice(0, from)
  const cutHead = head.length > BEFORE ? head.slice(-BEFORE).replace(/^\S*\s+/, '') : head
  const tail = text.slice(to)
  const cutTail = tail.length > AFTER ? tail.slice(0, AFTER).replace(/\s+\S*$/, '') : tail
  const lead = cutHead.length < head.length ? `…${cutHead}` : cutHead
  const end = cutTail.length < tail.length ? `${cutTail}…` : cutTail
  return {
    text: `${lead}${text.slice(from, to)}${end}`,
    from: lead.length,
    to: lead.length + to - from,
  }
}

function linesOf(block: Block): readonly string[] {
  switch (block.kind) {
    case 'code':
      return block.code.split('\n')
    case 'table':
      return [block.head, ...block.rows].map((row) => row.map(cellText).join(' · '))
    case 'quote':
      return block.blocks.flatMap(linesOf)
    case 'list':
      return block.items.flat().flatMap(linesOf)
    default:
      return 'text' in block ? [plainText(parseInline(block.text, false))] : []
  }
}

/** What the person reads of an exchange, a line at a time. */
export function readLines({
  question,
  answer,
}: Pick<PastExchange, 'question' | 'answer'>): string[] {
  const lines = [
    ...question.split('\n'),
    ...parseBlocks(answerText(answer), false).flatMap(linesOf),
  ]
  return lines.map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => line !== '')
}

export const findTitles = (chats: readonly ChatSummary[], words: string): readonly FoundChat[] =>
  chats.flatMap((chat) => {
    const title = findWords(chat.title, words)
    return title === null ? [] : [{ chat, title, passage: null }]
  })

/** The lines of the chats read so far, for the next letters typed. */
export interface TextReader {
  /** `null`: the chat cannot be read. */
  readonly lines: (chat: ChatSummary) => Promise<readonly string[] | null>
}

export function createTextReader(read: (id: string) => Promise<PastChat | null>): TextReader {
  const known = new Map<string, { readonly updatedAt: number; readonly lines: readonly string[] }>()
  return {
    lines: async ({ id, updatedAt }) => {
      const kept = known.get(id)
      if (kept?.updatedAt === updatedAt) return kept.lines
      const chat = await read(id)
      if (chat === null) return null
      const lines = chat.exchanges.flatMap(readLines)
      known.set(id, { updatedAt, lines })
      return lines
    },
  }
}

export interface TextSearch {
  readonly chats: readonly ChatSummary[]
  readonly words: string
  readonly reader: TextReader
  /** `false`: nobody waits for it any more. */
  readonly wanted: () => boolean
  readonly onFound: (found: FoundChat) => void
}

/** `true`: every text was read; `false`: the older ones were left out. */
export async function searchTexts(search: TextSearch): Promise<boolean> {
  const { chats, words, reader, wanted, onFound } = search
  let chars = 0
  for (const [index, chat] of chats.entries()) {
    if (index >= SEARCHED_CHATS || chars >= SEARCHED_CHARS) return false
    const lines = await reader.lines(chat)
    if (!wanted()) return true
    if (lines === null) continue
    chars += lines.reduce((sum, line) => sum + line.length, 0)
    for (const line of lines) {
      const found = findWords(line, words)
      if (found === null) continue
      onFound({ chat, title: null, passage: passageOf(found) })
      break
    }
  }
  return true
}
