/**
 * Why a block that was already live gets a new runtime. One line per rebuild:
 * without it a rebuild in the log cannot be told from a first build, and a press
 * lost around it has no cause.
 */
import type { PlannedBlock } from './composer-plan.js'
import type { LiveComposition } from './composer-verdict.js'

export function rebuildReasons(
  previous: LiveComposition,
  next: PlannedBlock,
  restarted: boolean,
): readonly string[] {
  const before = previous.planned
  const waited = before.target.kind === 'existing' && before.target.waiting !== null
  const reasons = [
    ...(restarted ? ['a restart was asked'] : []),
    ...(before.block.updatedAt !== next.block.updatedAt ? ['the block was saved'] : []),
    ...(before.block.enabled !== next.block.enabled ? ['the enabled switch changed'] : []),
    ...(waited ? ['it had waited for its target'] : []),
    ...(previous.runtime === null && !waited ? ['it had no runtime'] : []),
  ]
  return reasons.length > 0 ? reasons : ['its device or target changed']
}

/** Whether the new runtime writes where the old one wrote: its memory means nothing elsewhere. */
export function sameWriteTarget(
  previous: LiveComposition,
  next: PlannedBlock,
  device: LiveComposition['device'],
): boolean {
  const before = previous.planned.target
  if (next.target.kind === 'existing') {
    return before.kind === 'existing' && before.deviceId === next.target.deviceId
  }
  return before.kind === next.target.kind && previous.device === device
}
