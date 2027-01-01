import type { MediaAgeStep } from '@dominevo/types'

/** The age limit of one person. */
export interface AgeLimit {
  /** The highest age they may see; `null` without a limit. */
  readonly maxAge: MediaAgeStep | null
  /** Under a limit, what has no known age is shown too. Without a limit it changes nothing. */
  readonly showUnrated: boolean
}

/** What an administrator decided about one person. */
export interface PersonRule extends AgeLimit {
  /** The titles hidden from them by hand. */
  readonly hidden: ReadonlySet<string>
}

/** What the rule needs of an item, a title or something under one. */
export interface JudgedItem {
  readonly id: string
  /** The series of an episode, the album of a video. */
  readonly parentId: string | null
  /** The age of its own rating, else of its series'; `null` when neither has one. */
  readonly age: MediaAgeStep | null
}

/** A title the library does not hold: no administrator hid it, and nobody told its age. */
export const NOT_HELD: JudgedItem = { id: '', parentId: null, age: null }

/**
 * THE rule of who sees what. Every list, count, search result, shelf, item and media file is cut by
 * it, from the rows (`LibraryStore`) or from the index (`LibraryBrowser`), and by nothing after it.
 */
export function maySee(rule: PersonRule, item: JudgedItem): boolean {
  return whyNotSeen(rule, item) === null
}

/** What keeps a person from an item: hidden from them by hand, or above their age limit. */
export function whyNotSeen(rule: PersonRule, item: JudgedItem): 'hidden' | 'age' | null {
  if (rule.hidden.has(item.id)) return 'hidden'
  if (item.parentId !== null && rule.hidden.has(item.parentId)) return 'hidden'
  if (rule.maxAge === null) return null
  const allowed = item.age === null ? rule.showUnrated : item.age <= rule.maxAge
  return allowed ? null : 'age'
}
