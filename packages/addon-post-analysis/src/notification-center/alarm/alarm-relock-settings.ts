/** The persisted "lock it again every N minutes" lists, read back through a guard (D1296). */
import {
  applyRelockEveryEdit,
  type NcAlarmModeRelocks,
  NcAlarmModeRelocksSchema,
  type NcAlarmSettingsPatch,
} from '@dominevo/types'

/** Entries this release cannot trust (an unknown mode, a minute under the floor) are dropped. */
export function relockEveryFromPersisted(raw: unknown): NcAlarmModeRelocks[] {
  if (!Array.isArray(raw)) return []
  const lists: NcAlarmModeRelocks[] = []
  for (const entry of raw) {
    const parsed = NcAlarmModeRelocksSchema.safeParse(entry)
    if (parsed.success && !lists.some((l) => l.mode === parsed.data.mode)) lists.push(parsed.data)
  }
  return lists
}

/** What a patch makes of the lists; `null` = it does not touch them. Throws on a full list. */
export function relockEveryAfterPatch(
  current: readonly NcAlarmModeRelocks[],
  patch: Pick<NcAlarmSettingsPatch, 'relockEvery' | 'relockEveryEdit'>,
): NcAlarmModeRelocks[] | null {
  if (patch.relockEveryEdit === undefined) return patch.relockEvery ?? null
  const result = applyRelockEveryEdit(patch.relockEvery ?? current, patch.relockEveryEdit)
  if (result.kind === 'refused') {
    throw new Error(
      `the ${result.mode} lock-again list already holds ${result.max} locks — remove one first`,
    )
  }
  return result.lists
}

/** The lists without the locks that are gone, and which those were. */
export function relockEveryWithout(
  lists: readonly NcAlarmModeRelocks[],
  isDead: (deviceId: number) => boolean,
): { readonly next: NcAlarmModeRelocks[]; readonly dead: readonly number[] } {
  const next = lists
    .map((l) => ({ mode: l.mode, locks: l.locks.filter((e) => !isDead(e.deviceId)) }))
    .filter((l) => l.locks.length > 0)
  return { next, dead: lists.flatMap((l) => l.locks.map((e) => e.deviceId)).filter(isDead) }
}

/** Move one lock's intervals to another id; a mode where both have one keeps the target's. */
export function relockEveryMoved(
  lists: readonly NcAlarmModeRelocks[],
  from: number,
  to: number,
): { readonly next: NcAlarmModeRelocks[]; readonly outcome: 'moved' | 'merged' | null } {
  let outcome: 'moved' | 'merged' | null = null
  const next = lists.map((l) => {
    if (!l.locks.some((e) => e.deviceId === from)) return l
    if (l.locks.some((e) => e.deviceId === to)) {
      outcome = 'merged'
      return { mode: l.mode, locks: l.locks.filter((e) => e.deviceId !== from) }
    }
    outcome = outcome ?? 'moved'
    return {
      mode: l.mode,
      locks: l.locks.map((e) => (e.deviceId === from ? { ...e, deviceId: to } : e)),
    }
  })
  return { next, outcome }
}
