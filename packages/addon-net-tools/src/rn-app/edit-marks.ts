/**
 * edit-marks — the punctuation a phone may have put in place of what was typed. iOS replaces straight quotes with
 * curly ones and two hyphens with a dash unless the field says no, and React Native has no property for it
 * (`autoCorrect` is another setting). In a configuration file such a mark can stop a program from starting. The text
 * is never changed here: the marks are found, and the person decides.
 */
const MARKS = /[\u2018-\u201f\u00ab\u00bb\u2013\u2014]/g

export interface NewMarks {
  /** Each mark once, in the order it comes. */
  readonly marks: readonly string[]
  /** The first line that has one, counted from 1. */
  readonly line: number
}

function countOf(text: string): ReadonlyMap<string, number> {
  const found = text.match(MARKS) ?? []
  return found.reduce(
    (counts, mark) => new Map([...counts, [mark, (counts.get(mark) ?? 0) + 1]]),
    new Map<string, number>(),
  )
}

/** The marks `draft` has more of than the file; `null` when there is none. */
export function newMarks(file: string, draft: string): NewMarks | null {
  const before = countOf(file)
  const marks = [...countOf(draft)]
    .filter(([mark, count]) => count > (before.get(mark) ?? 0))
    .map(([mark]) => mark)
  if (marks.length === 0) return null
  const known = new Set(file.split('\n'))
  const at = draft
    .split('\n')
    .findIndex((line) => !known.has(line) && marks.some((mark) => line.includes(mark)))
  // A line that is in the file already was only repeated: the first line with the mark is as good as any.
  const first =
    at === -1 ? draft.split('\n').findIndex((l) => marks.some((m) => l.includes(m))) : at
  return { marks, line: first + 1 }
}
