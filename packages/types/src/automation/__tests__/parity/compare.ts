/** When two records of deeds are the same. */
import type { Deed } from './world.js'

/** What an automation does with a trigger, and the traces it hands in: beside the steps of a run, never between them. */
const AT_THE_DOOR = [
  'coreBlocks.claimManualRuns',
  'log info: automation trigger dropped',
  'log info: automation trigger queued',
  'log warn: could not report the run to the hub ledger',
]

function isAtTheDoor(deed: Deed): boolean {
  // the report that a run STARTED is not here: it must come before the first step
  if (deed.what === 'coreBlocks.reportAutomationRun') {
    return typeof deed.input === 'object' && deed.input !== null && 'trace' in deed.input
  }
  return AT_THE_DOOR.some((what) => deed.what.startsWith(what))
}

export interface Lanes {
  readonly door: readonly Deed[]
  readonly run: readonly Deed[]
}

/**
 * A run in progress and a trigger that arrives in the same millisecond do not wait for each other:
 * which one writes first depends on how many microtasks each takes, and nothing promises it. Each
 * lane keeps its own order, and every deed its time.
 */
export function lanesOf(deeds: readonly Deed[]): Lanes {
  return {
    door: deeds.filter(isAtTheDoor),
    run: deeds.filter((deed) => !isAtTheDoor(deed)),
  }
}

export const sameDeeds = (a: readonly Deed[], b: readonly Deed[]): boolean =>
  JSON.stringify(a) === JSON.stringify(b)

export const sameLanes = (a: readonly Deed[], b: readonly Deed[]): boolean =>
  JSON.stringify(lanesOf(a)) === JSON.stringify(lanesOf(b))
