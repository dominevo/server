/**
 * Where one title goes NOW: the targets of every rule that names it, each once.
 *
 * A target is used when it was looked at, is on, belongs to the rule's owner (or the owner is an
 * administrator, or the rule is for everyone), and its owner did not say "never about this title".
 * What could not be looked at is `unchecked`: owed, never called gone.
 */
import type { NotificationTargetsRead } from '@dominevo/types'
import type { MediaPerson } from './people.js'
import type { StoredRule } from './rule-store.js'

export interface Destination {
  readonly targetId: string
  /** Absent: it belongs to nobody (a group, a shared target). */
  readonly ownerUserId?: string
  /** The rules that name it. */
  readonly ruleIds: readonly string[]
}

export interface Miss {
  readonly ruleId: string
  readonly targetId?: string
  readonly reason:
    | 'no-recipients'
    | 'owner-gone'
    | 'owner-disabled'
    | 'owner-not-allowed'
    | 'owner-not-checked'
    | 'target-deleted'
    | 'target-not-seen'
    | 'target-off'
    | 'target-of-another'
    | 'title-stopped'
}

export interface Destinations {
  readonly ready: readonly Destination[]
  readonly unchecked: readonly Miss[]
  readonly leftOut: readonly Miss[]
}

const NO_ACCESS = {
  gone: 'owner-gone',
  disabled: 'owner-disabled',
  'not-allowed': 'owner-not-allowed',
} as const

/** The rules that are on and name this title. */
export function rulesFor(rules: readonly StoredRule[], titleKey: string): readonly StoredRule[] {
  return rules.filter(
    ({ enabled, config }) =>
      enabled && (config.scope === 'all' || config.titles.includes(titleKey)),
  )
}

/** Who never wants to hear about this title, whichever rule names it and whether theirs is on. */
function stoppedBy(rules: readonly StoredRule[], titleKey: string): ReadonlySet<string> {
  return new Set(
    rules.flatMap(({ ownerUserId, config }) =>
      ownerUserId !== null && config.exceptTitles.includes(titleKey) ? [ownerUserId] : [],
    ),
  )
}

export function destinationsOf(input: {
  readonly rules: readonly StoredRule[]
  readonly titleKey: string
  readonly people: readonly MediaPerson[]
  readonly targets: NotificationTargetsRead
}): Destinations {
  const { rules, titleKey, people, targets } = input
  const byId = new Map(targets.targets.map((target) => [target.id, target]))
  const stopped = stoppedBy(rules, titleKey)
  const ready = new Map<string, Destination>()
  const unchecked: Miss[] = []
  const leftOut: Miss[] = []
  for (const { id: ruleId, ownerUserId, config } of rulesFor(rules, titleKey)) {
    const owner = people.find((person) => person.id === ownerUserId)
    if (ownerUserId !== null) {
      const access = owner?.access ?? 'gone'
      if (access === 'unknown') {
        unchecked.push({ ruleId, reason: 'owner-not-checked' })
        continue
      }
      if (access !== 'allowed') {
        leftOut.push({ ruleId, reason: NO_ACCESS[access] })
        continue
      }
      if (stopped.has(ownerUserId)) {
        leftOut.push({ ruleId, reason: 'title-stopped' })
        continue
      }
    }
    if (config.targetIds.length === 0) leftOut.push({ ruleId, reason: 'no-recipients' })
    for (const targetId of new Set(config.targetIds)) {
      const target = byId.get(targetId)
      const foreign = target?.ownerUserId !== undefined && target.ownerUserId !== ownerUserId
      if (target === undefined) {
        if (targets.unreadable.length > 0)
          unchecked.push({ ruleId, targetId, reason: 'target-not-seen' })
        else leftOut.push({ ruleId, targetId, reason: 'target-deleted' })
      } else if (!target.enabled) {
        leftOut.push({ ruleId, targetId, reason: 'target-off' })
      } else if (ownerUserId !== null && foreign && owner?.isAdmin !== true) {
        leftOut.push({ ruleId, targetId, reason: 'target-of-another' })
      } else if (target.ownerUserId !== undefined && stopped.has(target.ownerUserId)) {
        leftOut.push({ ruleId, targetId, reason: 'title-stopped' })
      } else {
        ready.set(targetId, {
          targetId,
          ...(target.ownerUserId !== undefined ? { ownerUserId: target.ownerUserId } : {}),
          ruleIds: [...(ready.get(targetId)?.ruleIds ?? []), ruleId],
        })
      }
    }
  }
  return { ready: [...ready.values()], unchecked, leftOut }
}
