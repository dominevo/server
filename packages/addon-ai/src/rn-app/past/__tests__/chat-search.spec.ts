/** Finding a chat by its title and by what is written in it, and how a row of the list is said. */
import { describe, expect, it, vi } from 'vitest'
import type { ChatText } from '../../use-chat-text.js'
import {
  createTextReader,
  findTitles,
  findWords,
  type FoundChat,
  passageOf,
  readLines,
  SEARCHED_CHATS,
  searchTexts,
  type TextReader,
} from '../chat-search.js'
import type { ChatSummary } from '../chat-store.js'
import { chatAsText, chatDetail, dayOf, groupChats } from '../chat-words.js'
import { said, T0 } from './fixtures.js'

vi.mock(
  '@dominevo/viewer-kit',
  async () => (await import('../../__tests__/host-stubs/fake-host.js')).kit,
)

const summary = (id: string, more: Partial<ChatSummary> = {}): ChatSummary => ({
  id,
  title: id,
  createdAt: T0,
  updatedAt: T0,
  who: { who: 'hub', service: null },
  model: null,
  messages: 1,
  ...more,
})
const marked = (text: string, words: string): string | null => {
  const found = findWords(text, words)
  return found === null ? null : found.text.slice(found.from, found.to)
}

describe('the words looked for', () => {
  it.each([
    ['poi lascia LIEVITARE', 'lievit', 'LIEVIT'],
    ['il perché', 'perche', 'perché'],
    ['il perche\u0301 no', 'perché', 'perche\u0301'],
    ['🍞 pane', 'PANE', 'pane'],
    ['pane  e', ' pane ', 'pane'],
    ['Straße', 'strasse', null],
    ['ΟΔΟΣ', 'οδοσ', 'ΟΔΟΣ'],
    ['İstanbul è', 'istanbul e', 'İstanbul è'],
    ['pane', '   ', null],
    ['pane', 'pasta', null],
    ['a.b', '.', '.'],
  ])('%s has %s: %s', (text, words, expected) => {
    expect(marked(text, words)).toBe(expected)
  })

  it('are shown with a little of the line around them', () => {
    const line =
      'Impasta farina, acqua e sale, poi lascia lievitare due ore in un luogo tiepido, coperto da un panno umido e pulito'
    const found = findWords(line, 'lievit')
    const passage = found === null ? null : passageOf(found)
    expect(passage?.text).toBe(
      '…sale, poi lascia lievitare due ore in un luogo tiepido, coperto da un panno umido…',
    )
    expect(passage?.text.slice(passage.from, passage.to)).toBe('lievit')
  })

  it('are looked for in what is read, not in the signs of the markup', () => {
    const lines = readLines(
      said('Come?', '## Passi\n1. **Impasta** bene\n\n| Cosa | Ore |\n|---|---|\n| *Riposo* | 2 |'),
    )
    expect(lines).toEqual(['Come?', 'Passi', 'Impasta bene', 'Cosa · Ore', 'Riposo · 2'])
  })
})

describe('a search', () => {
  const run = async (chats: readonly ChatSummary[], words: string, wanted = () => true) => {
    const found: FoundChat[] = []
    const asked: string[] = []
    const reader = createTextReader(async (id) => {
      asked.push(id)
      if (id === 'broken') return null
      const exchanges = [said('Ricetta', id === 'pane' ? 'Fai *lievitare*.' : 'Perché no.')]
      return { title: id, createdAt: T0, updatedAt: T0, model: null, conversation: null, exchanges }
    })
    const search = { chats, words, reader, wanted, onFound: (one: FoundChat) => found.push(one) }
    const whole = await searchTexts(search)
    return { found, asked, whole, search }
  }

  it('goes on past a chat that cannot be read, and marks the place', async () => {
    const chats = ['broken', 'altro', 'pane'].map((id) => summary(id))
    const { found, whole } = await run(chats, 'lievit')
    expect(found).toMatchObject([
      { chat: { id: 'pane' }, passage: { text: 'Fai lievitare.', from: 4, to: 10 } },
    ])
    expect(whole).toBe(true)
  })

  it('reads the newest ones only, and says that it did not read them all', async () => {
    const chats = Array.from({ length: SEARCHED_CHATS + 1 }, (_, index) => summary(`c${index}`))
    const { asked, whole } = await run(chats, 'x')
    expect(asked).toHaveLength(SEARCHED_CHATS)
    expect(whole).toBe(false)
  })

  it('stops when nobody waits for it', async () => {
    const { asked, found } = await run([summary('pane'), summary('altro')], 'lievit', () => false)
    expect(asked).toEqual(['pane'])
    expect(found).toEqual([])
  })

  it('reads and folds a text once for the next letters typed', async () => {
    const { asked, search } = await run([summary('altro')], 'l')
    const folded = vi.spyOn(String.prototype, 'normalize')
    await searchTexts({ ...search, words: 'liev' })
    expect(asked).toEqual(['altro'])
    expect(folded).not.toHaveBeenCalled()
    folded.mockRestore()
  })

  it('lets the app go on between the chats, those read before included, and stops when it is told to', async () => {
    const chats = Array.from({ length: 20 }, (_, index) => summary(`c${index}`))
    const { search } = await run(chats, 'x')
    let clock = 0
    // Every look at the clock finds that much has passed.
    const now = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1000))
    let looked = 0
    let wanted = true
    const reader: TextReader = {
      lines: (chat) => {
        looked += 1
        if (looked === 2) setTimeout(() => (wanted = false), 0)
        return search.reader.lines(chat)
      },
    }
    await searchTexts({ ...search, reader, wanted: () => wanted })
    now.mockRestore()
    expect(wanted).toBe(false)
    expect(looked).toBe(2)
  })

  it('finds a title by itself', () => {
    expect(findTitles([summary('Pane'), summary('Piante')], 'pan')).toMatchObject([
      { chat: { id: 'Pane' }, title: { from: 0, to: 3 }, passage: null },
    ])
  })
})

describe('the rows', () => {
  const text: ChatText = (key, vars) =>
    key === 'chat.home.online'
      ? 'un servizio'
      : `${key}${vars === undefined ? '' : JSON.stringify(vars)}`
  const at = (day: number, hour: number): number => new Date(2026, 11, day, hour, 2).getTime()
  const words = { text, device: 'questo telefono', nowMs: at(28, 23), locale: 'it-IT' }

  it('are grouped by the day of the calendar', () => {
    const chats = [at(28, 0), at(27, 23), at(27, 0), at(26, 23)].map((updatedAt, index) =>
      summary(String(index), { updatedAt }),
    )
    expect(
      groupChats(chats, words.nowMs).map(({ day, chats: of }) => [day, of.map(({ id }) => id)]),
    ).toEqual([
      ['today', ['0']],
      ['yesterday', ['1', '2']],
      ['before', ['3']],
    ])
    expect(dayOf(at(29, 1), words.nowMs)).toBe('today')
  })

  it.each([
    [at(28, 18), false, 'chat.past.who.hub · 18:02'],
    [at(28, 18), true, 'chat.past.who.hub · chat.past.on.today'],
    [at(27, 9), false, 'chat.past.who.hub · 09:02'],
    [at(19, 9), false, 'chat.past.who.hub · 19 dicembre'],
    [new Date(2025, 0, 3).getTime(), true, 'chat.past.who.hub · 3 gennaio 2025'],
  ])('%s, alone %s: %s', (updatedAt, alone, expected) => {
    expect(chatDetail(words, summary('a', { updatedAt }), alone)).toBe(expected)
  })

  it.each([
    [{ who: 'device', service: null } as const, 'Questo telefono · 21:14'],
    [{ who: 'online', service: 'Example' } as const, 'Example · 21:14'],
    [{ who: 'online', service: null } as const, 'Un servizio · 21:14'],
    [null, '21:14'],
  ])('say who answered', (who, expected) => {
    expect(chatDetail(words, summary('a', { who }), false)).toBe(expected)
  })

  it('a whole chat as text says who said what', () => {
    expect(chatAsText(text, [said('Pane?', 'Tre **ore**.'), said('E poi?', '')])).toBe(
      'chat.past.you: Pane?\n\nchat.answer: Tre **ore**.\n\nchat.past.you: E poi?',
    )
  })
})
