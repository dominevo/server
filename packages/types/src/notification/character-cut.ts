// Cutting a text on a whole character, for every limit a destination sets. Pure.

/** What only ever continues the character before it: accents, variation selectors, skin tones, the joiner, the letters of a region's flag. */
const CONTINUES = /^[\p{M}\p{Emoji_Modifier}\u200d\u{e0020}-\u{e007f}]/u
const REGIONAL_AT_END = /\p{Regional_Indicator}+$/u
const REGIONAL = /^\p{Regional_Indicator}/u
/** Longer than any flag run or joined emoji a message holds: what is read around a cut. */
const AROUND_A_CUT = 64

function splitsSurrogates(text: string, index: number): boolean {
  return (
    /^[\udc00-\udfff]/.test(text.charAt(index)) && /[\ud800-\udbff]$/.test(text.charAt(index - 1))
  )
}

/** Whether cutting before `index` would leave half of what a person sees as one character. */
function splitsCharacter(text: string, index: number): boolean {
  if (splitsSurrogates(text, index)) return true
  const before = text.slice(Math.max(0, index - AROUND_A_CUT), index)
  const after = text.slice(index, index + 2)
  if (CONTINUES.test(after) || before.endsWith('\u200d')) return true
  if (!REGIONAL.test(after)) return false
  // A flag is two letters: the cut is inside one after an odd number of them.
  const letters = REGIONAL_AT_END.exec(before)?.[0].length ?? 0
  return (letters / 2) % 2 === 1
}

/**
 * Where to cut `text` so that at most `maxLen` UTF-16 units come before, on a whole character. No
 * `Intl.Segmenter`: not every engine this package runs on has one. One character longer than the
 * limit is cut inside, never inside a surrogate pair unless the limit is one unit.
 */
export function cutIndex(text: string, maxLen: number): number {
  if (text.length <= maxLen) return text.length
  for (let index = maxLen; index > 0; index -= 1) {
    if (!splitsCharacter(text, index)) return index
  }
  return Math.max(1, splitsSurrogates(text, maxLen) ? maxLen - 1 : maxLen)
}

/** `text` within `maxLen`, ending with "…" when something was left out. */
export function cutWithEllipsis(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return `${text.slice(0, cutIndex(text, maxLen - 1)).trimEnd()}…`
}
