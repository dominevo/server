/**
 * How many typing mistakes separate a typed word from a word of a text: a
 * wrong, missing or extra letter, or two neighbours swapped. The kinder a rule,
 * the more it finds by chance, so a short word and a word with a digit get no
 * tolerance. The rules are the app's; `tolerant-search-vectors.json` pins them.
 */

/** The length that forgives only two neighbours swapped: with another letter it is another word. */
const SWAP_ONLY = 4
/** From this many letters a mistake is also forgiven in a word still being typed. */
const MIN_LOOSE_PREFIX = 5
/** From this many letters a word may have two mistakes, and its first letter may be one of them. */
const MIN_LONG = 8

interface Distance {
  readonly whole: number
  /** The distance to the closest beginning of the word. */
  readonly prefix: number
}

/**
 * Edits from `a` to `b`, a swap of two neighbours counting as one; `null` as
 * soon as `max` cannot be met. Only the cells within `max` of the diagonal are
 * worked out: any other is already too far.
 */
function distance(a: string, b: string, max: number): Distance | null {
  const far = max + 1
  let beforeLast: readonly number[] = []
  let last: readonly number[] = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i += 1) {
    const row = new Array<number>(b.length + 1).fill(far)
    row[0] = i
    let best = i
    for (let j = Math.max(1, i - max); j <= Math.min(b.length, i + max); j += 1) {
      const same = a[i - 1] === b[j - 1]
      let cost = Math.min(
        (last[j] ?? far) + 1,
        (row[j - 1] ?? far) + 1,
        (last[j - 1] ?? far) + (same ? 0 : 1),
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        cost = Math.min(cost, (beforeLast[j - 2] ?? far) + 1)
      }
      row[j] = cost
      if (cost < best) best = cost
    }
    if (best > max) return null
    beforeLast = last
    last = row
  }
  return { whole: last[b.length] ?? far, prefix: Math.min(...last) }
}

/** A letter the word does not have at all is a mistake each time: most words are ruled out here. */
function tooManyForeignLetters(typed: string, word: string, max: number): boolean {
  let foreign = 0
  for (const letter of typed) {
    if (!word.includes(letter)) foreign += 1
    if (foreign > max) return true
  }
  return false
}

/** The same letters but for two neighbours swapped. */
function isOneSwap(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i += 1
  return (
    i < a.length - 1 && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)
  )
}

/** People get the first letter right, or swap it with the second: another first letter is another word. */
function startsAlike(typed: string, word: string): boolean {
  return typed[0] === word[0] || (typed[0] === word[1] && typed[1] === word[0])
}

function toleranceOf(typed: string): number {
  if (typed.length < SWAP_ONLY || /\p{N}/u.test(typed)) return 0
  return typed.length < MIN_LONG ? 1 : 2
}

/**
 * The mistakes of `typed` against `word` or its beginning, or `null` when they
 * are more than its length allows. Both are folded; a word that matches as it is
 * is the caller's to find first.
 */
export function mistakesIn(typed: string, word: string): number | null {
  const tolerance = toleranceOf(typed)
  if (tolerance === 0 || word.length < SWAP_ONLY) return null
  if (typed.length === SWAP_ONLY) return isOneSwap(typed, word) ? 1 : null
  if (word.length < typed.length - tolerance) return null
  if (typed.length < MIN_LONG && !startsAlike(typed, word)) return null
  const loosePrefix = typed.length >= MIN_LOOSE_PREFIX && word[0] === typed[0]
  if (!loosePrefix && word.length > typed.length + tolerance) return null
  if (tooManyForeignLetters(typed, word, tolerance)) return null
  const found = distance(
    typed,
    loosePrefix ? word.slice(0, typed.length + tolerance) : word,
    tolerance,
  )
  if (found === null) return null
  if (word.length <= typed.length + tolerance && found.whole <= tolerance) return found.whole
  return loosePrefix && found.prefix <= tolerance ? found.prefix : null
}
