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

/** The read of the off the hub's timer owes a device, and the line that says it failed. */
const TIMED_OFF_READ: ReadonlySet<string> = new Set([
  'timedRun.getStatus',
  'log error: on-for: whether a timed off is pending could not be read',
])

/**
 * The one thing a block asks today that the previous one could not: before it holds a device until
 * an area is empty, whether the hub's timer already owes that device an off (D1315). The scripted
 * hub owes none, so nothing that follows may change: only the read itself is set aside.
 */
export const withoutTimedOffReads = (deeds: readonly Deed[]): readonly Deed[] =>
  deeds.filter((deed) => !TIMED_OFF_READ.has(deed.what))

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
