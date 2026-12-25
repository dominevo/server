/**
 * edit-text — a file's text as a text field can hold it, and back. A field knows one kind of line break and may
 * drop a byte-order mark, so both are taken out before editing and put back on save: a line nobody touched is
 * written exactly as it was read.
 */

type LineEnding = '' | '\n' | '\r\n' | '\r'

interface TextLine {
  readonly text: string
  /** Empty only on the last line. */
  readonly ending: LineEnding
}

/** What the text field cannot hold of the text it was given. */
export interface TextShape {
  readonly mark: boolean
  readonly lines: readonly TextLine[]
}

export interface ShownText {
  readonly shown: string
  readonly shape: TextShape
}

const MARK = '\ufeff'

function endingOf(found: string): LineEnding {
  return found === '\r\n' || found === '\r' ? found : '\n'
}

function linesOf(text: string): readonly TextLine[] {
  const lines: TextLine[] = []
  let from = 0
  for (const found of text.matchAll(/\r\n|\n|\r/g)) {
    lines.push({ text: text.slice(from, found.index), ending: endingOf(found[0]) })
    from = found.index + found[0].length
  }
  return [...lines, { text: text.slice(from), ending: '' }]
}

export function toShown(text: string): ShownText {
  const mark = text.startsWith(MARK)
  const lines = linesOf(mark ? text.slice(MARK.length) : text)
  return { shown: lines.map((line) => line.text).join('\n'), shape: { mark, lines } }
}

/** The ending most lines have: what a new line gets. */
function usualEnding(lines: readonly TextLine[]): LineEnding {
  const count = (ending: LineEnding): number => lines.filter((l) => l.ending === ending).length
  const endings: readonly LineEnding[] = ['\r\n', '\r']
  return endings.reduce<LineEnding>((best, e) => (count(e) > count(best) ? e : best), '\n')
}

function sameFromStart(a: readonly TextLine[], b: readonly string[]): number {
  let same = 0
  while (same < a.length && same < b.length && a[same]?.text === b[same]) same += 1
  return same
}

function sameFromEnd(a: readonly TextLine[], b: readonly string[], atMost: number): number {
  let same = 0
  while (same < atMost && a[a.length - 1 - same]?.text === b[b.length - 1 - same]) same += 1
  return same
}

/** The text to write for what the field holds now. */
export function fromShown(shape: TextShape, shown: string): string {
  const texts = linesOf(shown).map((line) => line.text)
  const old = shape.lines
  const usual = usualEnding(old)
  const start = sameFromStart(old, texts)
  const end = sameFromEnd(old, texts, Math.min(old.length, texts.length) - start)
  const kept = (index: number): LineEnding => {
    if (index < start) return old[index]?.ending ?? ''
    const fromEnd = texts.length - index
    if (fromEnd <= end) return old[old.length - fromEnd]?.ending ?? ''
    // As many lines as before: a line changed in place keeps its ending.
    return old.length === texts.length ? (old[index]?.ending ?? '') : ''
  }
  const body = texts
    .map((text, i) => (i === texts.length - 1 ? text : `${text}${kept(i) || usual}`))
    .join('')
  return shape.mark ? `${MARK}${body}` : body
}
