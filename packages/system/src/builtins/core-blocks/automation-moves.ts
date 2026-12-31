/**
 * The order of automations changing plane (D1339): a few at a time, so that only the batch in hand
 * is down, and what guards a door or raises an alarm first.
 */
import type { AutomationRecipe } from '@dominevo/types'

/** How many automations change plane at once. */
export const MOVE_BATCH_SIZE = 8

const GUARDS = /"(?:actionId|cap|capName)":"(?:lock|alarm)[a-z-]*(?:\.[A-Za-z]+)?"/

/** Lower goes first: locks and alarms, then links, then the rest. */
export function moveRank(recipe: AutomationRecipe | null, link: boolean): number {
  if (recipe !== null && GUARDS.test(JSON.stringify(recipe))) return 0
  return link ? 1 : 2
}

export interface Batch<T> {
  readonly now: readonly T[]
  readonly later: readonly T[]
}

export function nextBatch<T>(items: readonly T[], rank: (item: T) => number): Batch<T> {
  const ordered = items.toSorted((a, b) => rank(a) - rank(b))
  return { now: ordered.slice(0, MOVE_BATCH_SIZE), later: ordered.slice(MOVE_BATCH_SIZE) }
}
