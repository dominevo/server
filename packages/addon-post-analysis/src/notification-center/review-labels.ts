/**
 * The labels a box of a review set can be given (planning#1499): what the app offers in place of
 * Correct / Wrong, with the box's own label preselected.
 *
 * Exactly one entry is `current`; its id is always `correct` and it is never in a group (an app that
 * reads anything else falls back to the plain answers). The other ids are the answers they stand for:
 * `wrong-as:<class>`, and `wrong` for "there is nothing". `class` only chooses an icon.
 */
import { eventKindLabel } from '@dominevo/types'
import { frameworkCatalogLookup } from '@dominevo/types/node'
import {
  macroOfKnownWord,
  toDetectorClassTiers,
} from '../pipeline-analytics/retrain/retrain-pipeline-boxes.js'
import type { ReviewSetBox } from './review-set.js'
import type { NcTextCatalog } from './text-catalog.js'

/** The prefix of an answer that names the class the box really is. */
export const WRONG_AS = 'wrong-as:'

export interface NcReviewLabel {
  readonly id: string
  readonly class: string
  readonly text: string
  readonly current?: true
  /** Behind "another animal" in the app. */
  readonly group?: 'animal'
}

/** The first choices, in the order the operator approved. */
const FIRST_LABELS: readonly string[] = ['person', 'vehicle', 'package', 'dog', 'cat', 'bird']
/** The choices behind "another animal"; `animal` itself is any animal not named. */
const OTHER_ANIMALS: readonly string[] = ['horse', 'deer', 'cow', 'sheep', 'squirrel', 'animal']

/** Words the shared kind dictionary does not have. */
const OWN_WORDS: ReadonlyMap<string, string> = new Map([
  ['deer', 'review.label.deer'],
  ['squirrel', 'review.label.squirrel'],
])

/** The word of a class, in the language of the texts. */
export function classLabel(texts: NcTextCatalog, className: string): string {
  const own = OWN_WORDS.get(className)
  return own !== undefined
    ? texts.text({ key: own })
    : eventKindLabel(className, texts.language, frameworkCatalogLookup(texts.language))
}

/** What the box is now: its finest label, with the macro class that carries it (`null`: it has none). */
function currentLabel(
  box: Pick<ReviewSetBox, 'className' | 'label'>,
  texts: NcTextCatalog,
): { readonly entry: NcReviewLabel; readonly macro: string | null } {
  const { macroClass: macro, label } = toDetectorClassTiers(box.className, box.label ?? undefined)
  const word = (label ?? macro ?? box.className).toLowerCase()
  // A person called "Cat" is no cat: a word is a kind only under its own macro class.
  const isKind = label === undefined || macroOfKnownWord(word) === macro
  return {
    macro,
    entry: {
      id: 'correct',
      class: isKind ? word : (macro ?? word),
      text: isKind ? classLabel(texts, word) : ownWord(label ?? word),
      current: true,
    },
  }
}

/** A name, a plate or a type no dictionary has: its own word, readable, nothing else touched. */
function ownWord(label: string): string {
  const spaced = label.replace(/_+/g, ' ').trim()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/**
 * The labels of a box. The current one takes the place of its own entry, or of its macro class when
 * the list does not have it; one that belongs behind "another animal" stands right before the group.
 * One with no macro class takes the place of nothing, and stands there too.
 */
export function labelsOfBox(
  box: Pick<ReviewSetBox, 'className' | 'label'>,
  texts: NcTextCatalog,
): readonly NcReviewLabel[] {
  const { entry: current, macro } = currentLabel(box, texts)
  const listed = [...FIRST_LABELS, ...OTHER_ANIMALS].includes(current.class)
  const replaced = listed ? current.class : macro
  const first = FIRST_LABELS.map((c) =>
    c === replaced ? current : { id: `${WRONG_AS}${c}`, class: c, text: classLabel(texts, c) },
  )
  const others = OTHER_ANIMALS.filter((c) => c !== replaced).map((c) => ({
    id: `${WRONG_AS}${c}`,
    class: c,
    text: c === 'animal' ? texts.text({ key: 'review.label.another' }) : classLabel(texts, c),
    group: 'animal' as const,
  }))
  return [
    ...first,
    ...(first.includes(current) ? [] : [current]),
    ...others,
    { id: 'wrong', class: 'none', text: texts.text({ key: 'review.label.nothing' }) },
  ]
}
