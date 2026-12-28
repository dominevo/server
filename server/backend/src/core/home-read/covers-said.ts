/** Which kinds of cover a sentence names: "le tende e le tapparelle del soggiorno" are two. Pure. */
import { normalizeSearchText } from '@dominevo/types'
import { coverKindsOf } from './cover-words.js'
import { isWord, tellingWords } from './home-names.js'

export interface CoversSaid {
  /** All the kinds named: a cover is meant when it is one of them. */
  readonly kinds: ReadonlySet<string>
  /** One question for each kind that stands beside an "and"; else the words as they were said. */
  readonly asks: readonly string[]
  /** The words that name no kind: "est" of "tapparella est". */
  readonly rest: readonly string[]
  /** Two kinds with no "and" between them: the words beside the first. `null` = they are not. */
  readonly apart: readonly string[] | null
}

interface Part {
  /** The words of its first kind: "tende" and "sole" are one, an awning. */
  readonly kind: readonly string[]
  readonly others: readonly string[]
  readonly kinds: readonly string[]
}

const AND = /[,;&+/]|(?<![\p{L}\p{N}])(?:e|ed|o|and|or|und|oder)(?![\p{L}\p{N}])/iu

const kindsOf = (word: string): readonly string[] => coverKindsOf((known) => isWord(word, known))

/** Kinds that follow each other narrow the first while one cover can be both; the rest widen it. */
function partOf(words: readonly string[]): Part {
  const start: Part & { readonly first: readonly string[] } = {
    kind: [],
    others: [],
    kinds: [],
    first: [],
  }
  return words.reduce((part, word) => {
    const kinds = kindsOf(word)
    if (kinds.length === 0) return { ...part, others: [...part.others, word] }
    const both = part.first.length === 0 ? kinds : part.first.filter((one) => kinds.includes(one))
    return both.length > 0
      ? {
          ...part,
          kind: [...part.kind, word],
          first: both,
          kinds: [...both, ...part.kinds.filter((one) => !part.first.includes(one))],
        }
      : { ...part, others: [...part.others, word], kinds: [...part.kinds, ...kinds] }
  }, start)
}

/** The "and" in the name of a room or a device joins no kinds. */
const withoutAndOf = (asked: string, names: readonly string[]): string =>
  names
    .map(normalizeSearchText)
    // Called "E" and nothing else, it is the word itself.
    .filter((name) => name.split(AND).filter((part) => part.trim() !== '').length > 1)
    .reduce(
      (text, name) => text.replaceAll(name, name.split(AND).join(' ')),
      normalizeSearchText(asked),
    )

/** `null` = the words name no kind of cover. `names`: what the rooms and the devices are called. */
export function coversSaid(asked: string, names: readonly string[] = []): CoversSaid | null {
  const words = tellingWords(asked)
  const rest = words.filter((word) => kindsOf(word).length === 0)
  const parts = withoutAndOf(asked, names)
    .split(AND)
    .map(tellingWords)
    .filter((part) => part.length > 0)
    .map(partOf)
  const named = parts.filter(({ kind }) => kind.length > 0)
  if (named.length === 0) return null
  const kinds = new Set(named.flatMap((one) => one.kinds))
  if (named.length === 1 || named.length < parts.length) {
    const { others } = partOf(words)
    const apart = others.some((word) => kindsOf(word).length > 0) ? others : null
    return { kinds, asks: [asked], rest, apart }
  }
  // "Of the living room" said once is said of both: never of the whole home for one of them.
  const placed = named.find(({ others }) => others.length > 0)?.others ?? []
  return {
    kinds,
    asks: named.map(({ kind, others }) =>
      [...kind, ...(others.length > 0 ? others : placed)].join(' '),
    ),
    rest,
    apart: null,
  }
}

/** Whether a thing is called exactly so, but for articles and the order of the words. */
export function isCalled(name: string, asked: string): boolean {
  if (normalizeSearchText(name) === normalizeSearchText(asked)) return true
  const [left, right] = [tellingWords(name), tellingWords(asked)]
  return left.length > 0 && left.toSorted().join(' ') === right.toSorted().join(' ')
}
