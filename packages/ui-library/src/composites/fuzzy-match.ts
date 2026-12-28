/**
 * One text against one query, by the search every selection component shares
 * (`tolerantSearch` in `@dominevo/types`): the words in any order, accents, case
 * and separators ignored, a typing mistake forgiven in a long word. A list with
 * several fields per row asks `tolerantSearch` / `tolerantFilter` instead.
 */
import { matchesTolerantly } from '@dominevo/types'

/** Whether `target` answers `query`. An empty query always matches. */
export function fuzzyMatch(query: string, target: string): boolean {
  return matchesTolerantly(query, { name: target })
}
