/** Which kinds and rules of an addon a caller sees, whatever the addon answered. */
import {
  ruleDevicesOf,
  unknownConfigFields,
  type AppRule,
  type AppRuleSourceStatus,
  type CapCaller,
  type IScopedLogger,
  type RuleKind,
  type SourceRule,
} from '@dominevo/types'
import type { DeviceSight } from './rule-devices.js'
import type { ItemsRead, SkippedItem } from './rule-sources.js'
import type { AllNotificationTargetsRead } from '../shared/all-notification-targets.js'
import { kindWithoutTargets, withoutTargets } from './rule-targets.js'

/** A rule as it is handed on. */
export type ShownRule = Omit<AppRule, 'addonId' | 'ownerName'>

function holdsFeature(feature: string | undefined, caller: CapCaller): boolean {
  return feature === undefined || (caller.features ?? []).includes(feature)
}

/** Whether the caller may have, change and test rules of this kind. */
export function mayUseKind(kind: RuleKind, caller: CapCaller): boolean {
  return caller.isAdmin || (kind.level === 'personal' && holdsFeature(kind.feature, caller))
}

/** Whether a person may read the house rules of this kind, as far as the kind goes. */
export function mayReadHouseRules(kind: RuleKind, caller: CapCaller): boolean {
  return kind.houseRules === 'readable' && holdsFeature(kind.feature, caller)
}

/** A kind whose house rules a person only reads: it may name targets of other people. */
function kindForReader(kind: RuleKind, targets: AllNotificationTargetsRead | null): RuleKind {
  const shown = kindWithoutTargets(kind, targets)
  // A declared field that is gone now would make the kind unreadable to an app.
  const left = (fields: readonly string[]): string[] => {
    const gone = unknownConfigFields(shown, fields)
    return fields.filter((field) => !gone.includes(field))
  }
  return {
    ...kind,
    ...shown,
    ...(kind.deviceFields !== undefined ? { deviceFields: left(kind.deviceFields) } : {}),
    ...(kind.targetFields !== undefined ? { targetFields: left(kind.targetFields) } : {}),
    canCreate: false,
    canTest: false,
  }
}

/** The kind as this caller is offered it; `null` when they are not. */
function offered(
  kind: RuleKind,
  caller: CapCaller,
  targets: AllNotificationTargetsRead | null,
): RuleKind | null {
  if (mayUseKind(kind, caller)) return kind
  return mayReadHouseRules(kind, caller) ? kindForReader(kind, targets) : null
}

/** An unreadable kind a person could never use is not told to them. */
function kindConcerns(skipped: SkippedItem, caller: CapCaller): boolean {
  if (caller.isAdmin) return true
  const { level, houseRules, feature } = skipped.raw
  if (level === 'admin' && houseRules !== 'readable') return false
  return typeof feature !== 'string' || holdsFeature(feature, caller)
}

export interface VisibleKinds {
  readonly kinds: readonly RuleKind[]
  readonly skipped: readonly SkippedItem[]
}

/**
 * `null`: this addon offers the caller nothing, and is not named to them. `targets` are
 * the targets of the hub, `null` when they are not known: a kind the caller only reads then comes
 * without its form and defaults, and so it does while an addon that runs does not say its targets.
 */
export function visibleKinds(
  read: ItemsRead<RuleKind>,
  caller: CapCaller,
  targets: AllNotificationTargetsRead | null,
): VisibleKinds | null {
  const kinds = read.items.flatMap((kind) => offered(kind, caller, targets) ?? [])
  const skipped = read.skipped.filter((item) => kindConcerns(item, caller))
  return kinds.length === 0 && skipped.length === 0 ? null : { kinds, skipped }
}

export function sourceStatus(
  addonId: string,
  skipped: readonly SkippedItem[],
  caller: CapCaller,
): AppRuleSourceStatus {
  if (skipped.length === 0) return { addonId, status: 'ok' }
  const ids = [...new Set(skipped.flatMap((item) => item.id ?? []))]
  return {
    addonId,
    status: 'partial',
    skipped: skipped.length,
    ...(caller.isAdmin && ids.length > 0 ? { skippedIds: ids } : {}),
  }
}

export interface RuleView {
  readonly addonId: string
  readonly kinds: readonly RuleKind[]
  readonly caller: CapCaller
  readonly sight: DeviceSight
  readonly logger: IScopedLogger
}

function skip(rule: SourceRule): SkippedItem {
  return { id: rule.id, raw: { ownerUserId: rule.ownerUserId } }
}

/** A person's own rules, and who else's the addon answered (left out, and said in the log). */
export function ownRules(view: RuleView, read: ItemsRead<SourceRule>): ItemsRead<SourceRule> {
  const { addonId, kinds, caller, logger } = view
  if (caller.isAdmin) return read
  const theirs = read.items.filter((rule) => rule.ownerUserId === caller.userId)
  const foreign = read.items.length - theirs.length
  if (foreign > 0) {
    logger.error('notification rules: the addon answered rules of somebody else; left out', {
      meta: { addonId, count: foreign },
    })
  }
  const unlisted: SkippedItem[] = []
  const items = theirs.filter((rule) => {
    const kind = kinds.find((candidate) => candidate.kindId === rule.kindId)
    if (kind !== undefined) return mayUseKind(kind, caller)
    logger.warn('notification rules: a rule of a kind the addon does not offer is left out', {
      meta: { addonId, ruleId: rule.id, kindId: rule.kindId },
    })
    unlisted.push(skip(rule))
    return false
  })
  const skipped = read.skipped.filter((item) => {
    const owner = item.raw['ownerUserId']
    return owner === undefined || owner === caller.userId
  })
  return { items, skipped: [...skipped, ...unlisted] }
}

/** A house rule as a person reads it: where it sends is not told. */
function ruleForReader(kind: RuleKind, rule: SourceRule): ShownRule {
  const targetIds = rule.targets.kind === 'ids' ? rule.targets.ids : []
  return {
    ...rule,
    config: withoutTargets(kind, rule.config, targetIds),
    targets: { kind: 'not-shown' },
    readOnly: true,
  }
}

/** The house rules of one readable kind a person sees: only when they see every device named. */
export async function readableHouseRules(
  view: RuleView,
  kind: RuleKind,
  read: ItemsRead<SourceRule>,
): Promise<ItemsRead<ShownRule>> {
  const { addonId, caller, sight, logger } = view
  const skipped: SkippedItem[] = []
  const judged = await Promise.all(
    read.items.map(async (rule): Promise<readonly ShownRule[]> => {
      if (rule.ownerUserId !== null || rule.kindId !== kind.kindId) return []
      const { deviceIds, unreadable } = ruleDevicesOf(kind.deviceFields, rule.config)
      const hidden = unreadable.length > 0 ? null : await sight.hiddenFrom(caller.userId, deviceIds)
      if (hidden !== null) return hidden.length === 0 ? [ruleForReader(kind, rule)] : []
      logger.warn('notification rules: a house rule cannot be judged for a person; left out', {
        meta: { addonId, ruleId: rule.id },
      })
      skipped.push(skip(rule))
      return []
    }),
  )
  // One the hub cannot read may name a device the person does not see: it is not told to them.
  return { items: judged.flat(), skipped }
}
