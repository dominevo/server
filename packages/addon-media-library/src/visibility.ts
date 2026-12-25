import type { MediaAgeStep } from '@dominevo/types'

/** What an administrator decided about one person. */
export interface PersonRule {
  /** The titles hidden from them by hand. */
  readonly hidden: ReadonlySet<string>
  /** The highest age they may see; `null` without a limit. */
  readonly maxAge: MediaAgeStep | null
}

/** What the rule needs of an item, a title or something under one. */
export interface JudgedItem {
  readonly id: string
  /** The series of an episode, the album of a video. */
  readonly parentId: string | null
  /** The age of its own rating, else of its series'; `null` when neither has one. */
  readonly age: MediaAgeStep | null
}

/**
 * A title whose age nobody knows, for a person with a limit: not shown. The limit is a promise about
 * what they cannot see, and an unknown age is no reason to believe it is kept.
 */
const UNRATED_PASSES_A_LIMIT = false

/**
 * THE rule of who sees what. Every list, count, search result, shelf, item and media file is cut by
 * it, from the rows (`LibraryStore`) or from the index (`LibraryBrowser`), and by nothing after it.
 */
export function maySee(rule: PersonRule, item: JudgedItem): boolean {
  if (rule.hidden.has(item.id)) return false
  if (item.parentId !== null && rule.hidden.has(item.parentId)) return false
  if (rule.maxAge === null) return true
  return item.age === null ? UNRATED_PASSES_A_LIMIT : item.age <= rule.maxAge
}
