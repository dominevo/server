/**
 * Per-target settings — the BASE rule of the rules engine (D1032).
 *
 * A rule's `targetOverrides` apply to EVERY delivery the rule makes: an event
 * row, a summary, a timelapse, a calendar digest. They live here, in the one
 * layer every row builder goes through, so a delivery path cannot forget them.
 *
 * Two halves:
 *  - AT ENQUEUE (this module): a target outside its own schedule gets no row
 *    (logged, D391); the others keep theirs. What survives is frozen on the
 *    row — the target's priority, its texts, its params, and the settings the
 *    dispatcher applies at send (`NcOutboxTargetSettings`).
 *  - AT SEND (`deliverable-fields.ts`): the dispatcher narrows the produced
 *    media and buttons to what the target asked for, and drops what its notifier
 *    does not deliver.
 *
 * Absent override = the rule's own value, so a rule saved before this layer
 * reads exactly as it did.
 */
import type {
  DeviceErrorSeverity,
  NcRuleTarget,
  NcTargetAttachment,
  NcTargetOverride,
  NcTargetOverrides,
  NotificationOpensOn,
} from '@dominevo/types'
import {
  modesOnlySite,
  opensOnFor,
  scheduleNamesUnreadModes,
  type IScopedLogger,
  type TimeSite,
} from '@dominevo/types'
import { isScheduleActive } from './rule-engine.js'

/** What a rule must carry for its targets to have settings. */
export interface TargetSettingsRule {
  readonly id: string
  readonly name: string
  readonly priority: number
  /** What the opened notification shows first, for every target that does not say otherwise. */
  readonly opensOn?: NotificationOpensOn | undefined
  readonly targetOverrides?: NcTargetOverrides | undefined
}

/**
 * The settings the dispatcher applies at send, frozen on the outbox row. Only
 * the keys the target set are present, so an ordinary row carries none; `opensOn` may be the rule's.
 */
export interface NcOutboxTargetSettings {
  readonly attachment?: NcTargetAttachment
  /** `false` = no action buttons for this target. */
  readonly actions?: false
  /** `true` = the target gets the correction tools: one boxed still, and a review set for an app (planning#1499). */
  readonly debugTools?: true
  /**
   * What the opened notification shows first (planning#1715): the target's choice, else the
   * rule's. Sent only when the notification has what it names (`opens-on-field.ts`).
   */
  readonly opensOn?: NotificationOpensOn
}

/** The per-target values a row builder freezes. */
export interface NcTargetDelivery {
  readonly priority: number
  readonly params: Readonly<Record<string, unknown>> | undefined
  /** The target's own texts (`{{var}}` templates), still unrendered. */
  readonly texts: { readonly title?: string; readonly body?: string } | undefined
  readonly settings: NcOutboxTargetSettings | undefined
}

/**
 * The targets of this fire that are inside their OWN schedule. A target with
 * none follows the rule (whose own schedule the caller already passed). A
 * target outside its window gets no row and says so (D391); the others of the
 * same fire still deliver. Every row builder passes here, so this is also where a
 * target that gets a row but loses its opening choice is named.
 */
export function targetsInSchedule<T extends Pick<NcRuleTarget, 'targetId'>>(
  logger: IScopedLogger,
  rule: TargetSettingsRule,
  targets: readonly T[],
  at: number,
  deviceId: number,
  site?: TimeSite,
): readonly T[] {
  const inSchedule = targets.filter((target) => {
    const schedule = rule.targetOverrides?.[target.targetId]?.schedule
    if (schedule === undefined || isScheduleActive(schedule, at, modesOnlySite(site))) return true
    logger.info('notification target skipped: outside its own schedule', {
      tags: { deviceId },
      meta: {
        ruleId: rule.id,
        rule: rule.name,
        targetId: target.targetId,
        at,
        ...(scheduleNamesUnreadModes(schedule, site) ? { siteModesUnread: true } : {}),
      },
    })
    return false
  })
  for (const { targetId } of inSchedule) {
    if (!losesDebugTools(rule, rule.targetOverrides?.[targetId])) continue
    logger.info('notification target does not open on what was chosen', {
      tags: { deviceId },
      meta: {
        ruleId: rule.id,
        rule: rule.name,
        targetId,
        opensOnDropped: 'debug',
        reason: 'debug-tools-off',
      },
    })
  }
  return inSchedule
}

/** The debug tools open only where they are on; the rule alone does not switch them on. */
function losesDebugTools(
  rule: TargetSettingsRule,
  override: NcTargetOverride | undefined,
): boolean {
  return opensOnFor(rule.opensOn, override) === 'debug' && override?.debugTools !== true
}

function settingsOf(
  rule: TargetSettingsRule,
  override: NcTargetOverride | undefined,
): NcOutboxTargetSettings | undefined {
  const opensOn = opensOnFor(rule.opensOn, override)
  const settings: NcOutboxTargetSettings = {
    ...(override?.attachment !== undefined ? { attachment: override.attachment } : {}),
    ...(override?.actions === false ? { actions: false } : {}),
    ...(override?.debugTools === true ? { debugTools: true } : {}),
    ...(opensOn !== undefined && !losesDebugTools(rule, override) ? { opensOn } : {}),
  }
  return Object.keys(settings).length > 0 ? settings : undefined
}

/**
 * The priority a fault's tier is delivered at, on the scale every notifier
 * already filters on (1..5): an error is the rule's own priority, a warning is
 * one level below it. A notifier whose minimum is the rule's priority therefore
 * hears the errors and not the warnings, with nothing set on the rule.
 */
export function faultTierPriority(priority: number, tier: DeviceErrorSeverity | undefined): number {
  return tier === 'warning' ? Math.max(1, priority - 1) : priority
}

/**
 * One target's values for a row: the override where it names a field, the
 * rule's own elsewhere. A priority override also outranks a legacy
 * `params.priority`, which the dispatcher would otherwise read first, and is
 * the operator's exact choice for that target: a fault's tier moves only the
 * rule's own priority ({@link faultTierPriority}).
 */
export function targetDelivery(
  rule: TargetSettingsRule,
  target: NcRuleTarget,
  faultTier?: DeviceErrorSeverity,
): NcTargetDelivery {
  const override = rule.targetOverrides?.[target.targetId]
  const texts = override?.template
  const settings = settingsOf(rule, override)
  if (override?.priority === undefined) {
    return {
      priority: faultTierPriority(rule.priority, faultTier),
      params: target.params,
      texts,
      settings,
    }
  }
  const { priority: _legacy, ...params } = target.params ?? {}
  return {
    priority: override.priority,
    params: Object.keys(params).length > 0 ? params : undefined,
    texts,
    settings,
  }
}
