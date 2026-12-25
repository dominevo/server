/**
 * How many lines the phone needs for a drawn text (planning#1607), so the hub knows whether an
 * opened notification shows ALL of it. Measured on the renderer of the first app that turns the
 * pages of a list (iPhone 0.1.222): it honours `lines`, draws four at most and ends the last in "…".
 *
 * Rather a line too many than one too few: a text judged whole takes the place of the body.
 */

/** The most lines a drawn text gets. */
export const NOTIFICATION_TEXT_LINES_MAX = 4

/** The narrowest an opened notification is drawn, in points, and the padding of its card. */
const AREA_WIDTH = 343
const CARD_PADDING = 24
/** The largest text size of the system's ordinary slider, over the default one. */
const LARGE_TEXT = 23 / 17
/** The width of a content at the default size, and at the large one: there a line holds less. */
export const DRAWN_WIDTH = {
  usual: AREA_WIDTH - CARD_PADDING,
  large: AREA_WIDTH / LARGE_TEXT - CARD_PADDING,
} as const
export type DrawnWidth = keyof typeof DRAWN_WIDTH

const FONT_POINTS = { s: 12, m: 14, l: 17 } as const
export type DrawnTextSize = keyof typeof FONT_POINTS

/** The widths of the system font, in shares of its size; the first class that matches. */
const LETTERS: ReadonlyArray<readonly [letters: RegExp, share: number]> = [
  [/[ij]/u, 0.25],
  [/[\s',.:;|\u00B7Il]/u, 0.3],
  [/[!/\\()[\]{}frt]/u, 0.4],
  [/["*`\u00B0-]/u, 0.5],
  [/[?Jksvxyz]/u, 0.55],
  [/[7EFL_acehnou\u00E0-\u00E5\u00E7-\u00FC\u2013]/u, 0.6],
  [/[mM\u0436\u0448\u0449\u044E]/u, 0.95],
  [/[w\u03C9]/u, 0.8],
  [/[\p{Ll}\p{Nd}#$+<=>PST^~\u20AC]/u, 0.65],
  [/[W%@\u00E6\u0153\u2014\u2026]/u, 1],
  [/[\p{Lu}&]/u, 0.8],
]
/** Wide scripts and marks; a picture is wider than its size. */
const OTHER_LETTER = 1
const PICTURE = 1.45

const SHARES = new Map<string, number>()

function letterShare(letter: string): number {
  const share = SHARES.get(letter) ?? measuredShare(letter)
  SHARES.set(letter, share)
  return share
}

function measuredShare(letter: string): number {
  if (/\p{Extended_Pictographic}/u.test(letter)) return PICTURE
  if (/\p{M}|\u200D|\uFE0F/u.test(letter)) return 0
  return LETTERS.find(([letters]) => letters.test(letter))?.[1] ?? OTHER_LETTER
}

/** The width of a text on one line, in points. */
export function drawnTextWidth(text: string, size: DrawnTextSize): number {
  let shares = 0
  for (const letter of text) shares += letterShare(letter)
  return shares * FONT_POINTS[size]
}

/** The lines `text` takes in `width` points: broken after a word, a word past the width anywhere. */
export function drawnTextLines(text: string, size: DrawnTextSize, width: number): number {
  const space = drawnTextWidth(' ', size)
  let lines = 0
  for (const paragraph of text.split('\n')) {
    lines += 1
    let used = 0
    for (const word of paragraph.split(/\s+/)) {
      const own = drawnTextWidth(word, size)
      if (used > 0 && used + space + own > width) {
        lines += 1
        used = 0
      }
      used += (used > 0 ? space : 0) + own
      if (used > width) {
        const more = Math.ceil(used / width) - 1
        lines += more
        used -= more * width
      }
    }
  }
  return lines
}
