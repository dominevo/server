import type { NcTargetOverride } from '@dominevo/types'

/** The entry after a change; `undefined` when nothing is overridden any more. */
export function nextTargetOverrideEntry(
  current: NcTargetOverride | undefined,
  change: Partial<NcTargetOverride>,
): NcTargetOverride | undefined {
  const merged: NcTargetOverride = { ...current, ...change }
  const clean: NcTargetOverride = {
    ...(merged.attachment !== undefined ? { attachment: merged.attachment } : {}),
    ...(merged.schedule !== undefined && merged.schedule.windows.length > 0
      ? { schedule: merged.schedule }
      : {}),
    // The other fields the hub stores for this notifier ride through untouched.
    ...(merged.template !== undefined ? { template: merged.template } : {}),
    ...(merged.priority !== undefined ? { priority: merged.priority } : {}),
    ...(merged.actions !== undefined ? { actions: merged.actions } : {}),
    ...(merged.debugTools !== undefined ? { debugTools: merged.debugTools } : {}),
  }
  return Object.keys(clean).length === 0 ? undefined : clean
}
