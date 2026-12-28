/**
 * The one search of every selection component: the hub's device search and the
 * pickers of the admin UI ask it, so they find the same things.
 *
 * Every word of the query must match a word of the item, in any order and in any
 * field; case, accents and separators do not count; a long enough word may hold a
 * typing mistake ({@link mistakesIn}). Results come best first: the start of the
 * name, the start of a word of it, inside one, then the other fields (type, role,
 * room, integration), then a mistake.
 *
 * For CHOOSING only. Logs, events and state values keep an exact search: there
 * the letters are what one looks for.
 */
import { normalizeSearchText } from './search-match.js'
import { mistakesIn } from './typing-mistakes.js'

type SearchText = string | null | undefined

export interface TolerantSearchFields {
  /** What the item is called: a match here comes before any other. */
  readonly name: string
  /** Its other words, in the reader's language: type, role, room, integration. */
  readonly details?: readonly SearchText[]
  /** Ids and stored values with letters: a piece finds them, a mistake does not. */
  readonly codes?: readonly SearchText[]
  /** Numbers that identify the item: matched only whole. */
  readonly ids?: readonly SearchText[]
}

/** From this many letters a word is also found in the middle of another. */
const MIN_INSIDE = 3

const TIER = {
  id: 0,
  wholeName: 1,
  nameStart: 2,
  wordStart: 3,
  inside: 4,
  detail: 5,
  mistake: 6,
  detailMistake: 7,
} as const

/** A score is `tier * TIER_STEP + cost`: a cost orders the results of one tier. */
const TIER_STEP = 1000
const MAX_COST = TIER_STEP - 1

const WHOLE_COST = 0
const START_COST = 1
const INSIDE_COST = 2
const CODE_COST = 3
const MISTAKE_COST = 10

interface Hit {
  readonly tier: number
  readonly cost: number
}

interface Text {
  readonly folded: string
  readonly words: readonly string[]
  /** The words with nothing between them, and where each one starts in it. */
  readonly joined: string
  readonly starts: readonly number[]
}

function textOf(raw: string): Text {
  const folded = normalizeSearchText(raw)
  const words = folded.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '')
  const starts: number[] = []
  let at = 0
  for (const word of words) {
    starts.push(at)
    at += word.length
  }
  return { folded, words, joined: words.join(''), starts }
}

interface QueryWord {
  readonly text: string
  readonly hasLetter: boolean
  readonly forgiving: boolean
  /** Numbers with signs between them (an address, a date, a version): read as written. */
  readonly literal: boolean
  /** What a mistake costs against each word already met: one word returns in a thousand rows. */
  readonly mistakes: Map<string, number | null>
}

function queryWord(text: string, forgiving = true): QueryWord {
  return { text, hasLetter: /\p{L}/u.test(text), forgiving, literal: false, mistakes: new Map() }
}

function numbersAsWritten(text: string): QueryWord {
  return { text, hasLetter: false, forgiving: false, literal: true, mistakes: new Map() }
}

/** "192.0.2.5" of "(192.0.2.5)", or `null` when the chunk is not numbers with signs between them. */
function numbersOf(chunk: Text): string | null {
  if (chunk.words.length < 2 || !chunk.words.every((word) => /^\p{N}+$/u.test(word))) return null
  return /\p{N}.*\p{N}/u.exec(chunk.folded)?.[0] ?? null
}

/** `count` neighbouring words read as one ("wi-fi" for "Wifi"). */
interface JoinedWords {
  readonly count: number
  readonly word: QueryWord
}

interface QueryStep {
  readonly word: QueryWord
  readonly joined: readonly JoinedWords[]
}

function stepsOf(query: string): readonly QueryStep[] {
  const numbers = new Set<string>()
  const chunks = query.split(/\s+/u).map((raw): readonly string[] => {
    const chunk = textOf(raw)
    const written = numbersOf(chunk)
    if (written === null) return chunk.words
    numbers.add(written)
    return [written]
  })
  const words = chunks.flat()
  const joinedAt = new Map<number, readonly string[]>()
  let at = 0
  for (const parts of chunks) {
    if (parts.length > 1) joinedAt.set(at, parts)
    at += parts.length
  }
  return words.map((text, index): QueryStep => {
    if (numbers.has(text)) return { word: numbersAsWritten(text), joined: [] }
    const chunk = joinedAt.get(index)
    const next = words[index + 1]
    return {
      word: queryWord(text),
      joined: [
        ...(chunk === undefined ? [] : [{ count: chunk.length, word: queryWord(chunk.join('')) }]),
        // Two words a space separates: only as they are, and "la m" is not "lam".
        ...(next === undefined || numbers.has(next) || text.length < MIN_INSIDE
          ? []
          : [{ count: 2, word: queryWord(text + next, false) }]),
      ],
    }
  })
}

function better(a: Hit | null, b: Hit | null): Hit | null {
  if (a === null) return b
  if (b === null) return a
  return b.tier < a.tier || (b.tier === a.tier && b.cost < a.cost) ? b : a
}

const isDigit = (letter: string | undefined): boolean =>
  letter !== undefined && /\p{N}/u.test(letter)

/** In the middle of a word. A number is found after letters ("cam615"), never inside a longer number. */
function isInside(word: string, typed: QueryWord): boolean {
  const at = word.indexOf(typed.text)
  return at >= 0 && (typed.hasLetter || !isDigit(word[at - 1]))
}

type Place = 'name-start' | 'word-start' | 'inside'

function writtenIn(text: Text, numbers: string): { place: Place; cost: number } | null {
  const at = text.folded.indexOf(numbers)
  if (at < 0 || isDigit(text.folded[at - 1])) return null
  const cost = text.folded.length === numbers.length ? WHOLE_COST : START_COST
  return { place: at === 0 ? 'name-start' : 'word-start', cost }
}

/** Where the typed word is in the text, letter by letter. */
function exactIn(text: Text, typed: QueryWord): { place: Place; cost: number } | null {
  if (typed.literal) return writtenIn(text, typed.text)
  const { joined, starts, words } = text
  if (!joined.includes(typed.text)) return null
  let started: { place: Place; cost: number } | null = null
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] ?? ''
    const isWhole = word === typed.text
    const starting =
      isWhole ||
      word.startsWith(typed.text) ||
      (typed.hasLetter &&
        word.length < typed.text.length &&
        joined.startsWith(typed.text, starts[index]))
    if (!starting) continue
    const place = index === 0 ? 'name-start' : 'word-start'
    const cost = isWhole ? WHOLE_COST : START_COST
    if (index === 0) return { place, cost }
    if (started === null || cost < started.cost) started = { place, cost }
  }
  if (started !== null) return started
  if (typed.text.length < MIN_INSIDE) return null
  return words.some((word) => isInside(word, typed)) ? { place: 'inside', cost: INSIDE_COST } : null
}

const TIER_OF_PLACE: Readonly<Record<Place, number>> = {
  'name-start': TIER.nameStart,
  'word-start': TIER.wordStart,
  inside: TIER.inside,
}

function mistakeIn(text: Text, typed: QueryWord): number | null {
  let best: number | null = null
  for (const word of text.words) {
    let found = typed.mistakes.get(word)
    if (found === undefined) {
      found = mistakesIn(typed.text, word)
      typed.mistakes.set(word, found)
    }
    if (found !== null && (best === null || found < best)) best = found
  }
  return best
}

interface ItemTexts {
  readonly name: Text
  readonly details: readonly Text[]
  readonly codes: readonly Text[]
  readonly ids: readonly string[]
}

function hitOf(item: ItemTexts, typed: QueryWord): Hit | null {
  if (item.ids.includes(typed.text)) return { tier: TIER.id, cost: WHOLE_COST }
  const inName = exactIn(item.name, typed)
  if (inName !== null) return { tier: TIER_OF_PLACE[inName.place], cost: inName.cost }
  let best: Hit | null = null
  for (const text of item.details) {
    const found = exactIn(text, typed)
    if (found !== null) best = better(best, { tier: TIER.detail, cost: found.cost })
  }
  for (const text of item.codes) {
    const found = exactIn(text, typed)
    if (found !== null) best = better(best, { tier: TIER.detail, cost: found.cost + CODE_COST })
  }
  if (best !== null || !typed.forgiving) return best
  const nameMistake = mistakeIn(item.name, typed)
  if (nameMistake !== null) return { tier: TIER.mistake, cost: nameMistake * MISTAKE_COST }
  for (const text of item.details) {
    const found = mistakeIn(text, typed)
    if (found !== null) {
      best = better(best, { tier: TIER.detailMistake, cost: found * MISTAKE_COST })
    }
  }
  return best
}

/** All the words together: as good as the worst of them. `null` when one matches nothing. */
function hitOfAll(item: ItemTexts, steps: readonly QueryStep[]): Hit | null {
  const rest: (Hit | null)[] = new Array<Hit | null>(steps.length + 1).fill(null)
  rest[steps.length] = { tier: TIER.id, cost: 0 }
  const then = (count: number, word: QueryWord): Hit | null => {
    const after = rest[count] ?? null
    if (after === null) return null
    const here = hitOf(item, word)
    return here === null
      ? null
      : { tier: Math.max(here.tier, after.tier), cost: here.cost + after.cost }
  }
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index]
    if (step === undefined) continue
    let best = then(index + 1, step.word)
    for (const { count, word } of step.joined) best = better(best, then(index + count, word))
    rest[index] = best
  }
  return rest[0] ?? null
}

/** A query parsed once and asked of many items. */
export interface TolerantQuery {
  /** Nothing was typed: every item matches. */
  readonly isBlank: boolean
  /** How well an item answers: lower is better, `null` is no match. A blank query answers 0. */
  readonly score: (fields: TolerantSearchFields) => number | null
}

export function tolerantQuery(query: string): TolerantQuery {
  const typed = textOf(query)
  if (typed.folded === '') return { isBlank: true, score: () => 0 }
  const steps = stepsOf(query)
  // A type, a room and an integration return in every row: each is split once.
  const known = new Map<string, Text>()
  const read = (raw: string): Text => {
    const text = known.get(raw) ?? textOf(raw)
    known.set(raw, text)
    return text
  }
  const readAll = (texts: readonly SearchText[] | undefined): readonly Text[] =>
    (texts ?? []).flatMap((raw) =>
      raw === null || raw === undefined || raw === '' ? [] : [read(raw)],
    )

  const score = (fields: TolerantSearchFields): number | null => {
    const name = textOf(fields.name)
    if (steps.length === 0) {
      // Signs alone ("%") hold no word: they are looked for as they are.
      if (name.folded.includes(typed.folded)) return TIER.inside * TIER_STEP
      const others = [...readAll(fields.details), ...readAll(fields.codes)]
      return others.some((text) => text.folded.includes(typed.folded))
        ? TIER.detail * TIER_STEP
        : null
    }
    const hit = hitOfAll(
      {
        name,
        details: readAll(fields.details),
        codes: readAll(fields.codes),
        ids: (fields.ids ?? []).flatMap((id) =>
          id === null || id === undefined ? [] : [normalizeSearchText(id)],
        ),
      },
      steps,
    )
    if (hit === null) return null
    const tier =
      hit.tier === TIER.id
        ? TIER.id
        : name.joined === typed.joined
          ? TIER.wholeName
          : name.joined.startsWith(typed.joined) && hit.tier <= TIER.inside
            ? Math.min(hit.tier, TIER.nameStart)
            : hit.tier
    return tier * TIER_STEP + Math.min(hit.cost, MAX_COST)
  }
  return { isBlank: false, score }
}

export function matchesTolerantly(query: string, fields: TolerantSearchFields): boolean {
  return tolerantQuery(query).score(fields) !== null
}

/** The items that match, best first, equal ones in their order; a blank query returns the list itself. */
export function tolerantSearch<T>(
  items: readonly T[],
  query: string,
  fieldsOf: (item: T) => TolerantSearchFields,
): readonly T[] {
  const parsed = tolerantQuery(query)
  if (parsed.isBlank) return items
  return items
    .flatMap((item) => {
      const score = parsed.score(fieldsOf(item))
      return score === null ? [] : [{ item, score }]
    })
    .sort((a, b) => a.score - b.score)
    .map(({ item }) => item)
}

/** The items that match, in the order of the list: for a table, which has an order of its own. */
export function tolerantFilter<T>(
  items: readonly T[],
  query: string,
  fieldsOf: (item: T) => TolerantSearchFields,
): readonly T[] {
  const parsed = tolerantQuery(query)
  if (parsed.isBlank) return items
  return items.filter((item) => parsed.score(fieldsOf(item)) !== null)
}
