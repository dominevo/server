/**
 * The notification center's OWN errors — the ones the app raises, as opposed
 * to a hub refusal.
 *
 * A hub refusal is shown verbatim (`RuleErrorBanner`): the hub is the
 * validation authority and its message names the thing to fix. An error the
 * APP raises has no such author, and its English `message` is a log line, not
 * something to put in front of an Italian operator (final review m6). Each one
 * therefore carries the i18n key the screen shows instead.
 */
import type { NotificationOpensOn, TimelapseRule } from '@dominevo/types'
import type {
  NcRule,
  NcRuleClearableKey,
  NcSummaryRuleClearableKey,
  NcSystemEventDelivery,
  NcTimelapseRuleClearableKey,
} from './nc-wire.js'

/** An app-raised error with the translation key a screen shows for it. */
export class NcLocalizedError extends Error {
  readonly i18nKey: string

  constructor(i18nKey: string, message: string) {
    super(message)
    this.name = 'NcLocalizedError'
    this.i18nKey = i18nKey
  }
}

/** Any key an editor may send in `clear`, across the three rule families. */
export type NcAnyClearableKey =
  | NcRuleClearableKey
  | NcTimelapseRuleClearableKey
  | NcSummaryRuleClearableKey

/**
 * The hub accepted the save but did NOT remove the fields it was asked to
 * clear — an addon older than the `clear` it was sent strips the key and
 * answers success (final review I4). The editor must stay open with its draft,
 * not report a save that the next read reverts.
 */
export class NcHubTooOldToClearError extends NcLocalizedError {
  readonly keys: readonly NcAnyClearableKey[]

  constructor(keys: readonly NcAnyClearableKey[]) {
    super(
      'v2.nc.rules.editor.hubTooOldToClear',
      `hub kept fields it was asked to clear: ${keys.join(', ')}`,
    )
    this.name = 'NcHubTooOldToClearError'
    this.keys = keys
  }
}

/**
 * The hub answered an enable switch with success, but the rule it RETURNED is
 * not in the state asked for. The switch must go back to what the hub holds
 * and say so — never show a state the hub did not accept.
 */
export class NcRuleEnableNotAppliedError extends NcLocalizedError {
  constructor(ruleId: string, asked: boolean) {
    super('v2.nc.rules.enableNotApplied', `hub kept rule ${ruleId} ${asked ? 'off' : 'on'}`)
    this.name = 'NcRuleEnableNotAppliedError'
  }
}

/** A saved rule, as far as this check reads it: any of the cleared keys. */
export type NcClearedRuleView<K extends NcAnyClearableKey> = Readonly<Partial<Record<K, unknown>>>

/**
 * Throw when a cleared key is still on the rule the hub RETURNED.
 *
 * Read off the response the phone already holds — no second request. A field
 * the hub removed is absent from the stored rule (every clearable key is
 * `.optional()` with no default, on the hub and in the mirrors).
 */
export function assertClearsLanded<K extends NcAnyClearableKey>(
  rule: NcClearedRuleView<K>,
  clear: readonly K[] | undefined,
): void {
  const kept = (clear ?? []).filter((key) => rule[key] !== undefined)
  if (kept.length > 0) throw new NcHubTooOldToClearError(kept)
}

/** The i18n key for an app-raised error, or `undefined` for a hub refusal. */
export function ncErrorKey(error: unknown): string | undefined {
  return error instanceof NcLocalizedError ? error.i18nKey : undefined
}

/** What the editor says when a hub older than D647 kept a summary rule as instant. */
const NC_SUMMARY_NOT_KEPT_KEY = 'v2.nc.rules.editor.summaryNotKept'

/**
 * The hub STORED the rule and dropped a part of it, being too old to know that part. On a create the
 * rule now exists: the editor must switch to editing it, or the next Save creates a second one.
 */
export abstract class NcRuleNotKeptError extends NcLocalizedError {
  readonly rule: NcRule

  constructor(i18nKey: string, message: string, rule: NcRule) {
    super(i18nKey, message)
    this.rule = rule
  }
}

/**
 * The hub answered a save that asked for a STATE SUMMARY (D647) with a rule
 * that has none: a hub older than D647 strips the key it does not know and
 * stores the rule as it was — instant, a notification per event. Said, never
 * reported as a saved summary the next read would contradict.
 */
export class NcSummaryNotKeptError extends NcRuleNotKeptError {
  constructor(rule: NcRule) {
    super(
      NC_SUMMARY_NOT_KEPT_KEY,
      `hub did not keep systemEventDelivery: summary on rule ${rule.id} (the hub is too old to keep a summary)`,
      rule,
    )
    this.name = 'NcSummaryNotKeptError'
  }
}

/** A rule's delivery, as far as {@link assertSummaryDeliveryLanded} reads it. */
export interface NcSummaryDeliveryView {
  readonly systemEventDelivery?: NcSystemEventDelivery | undefined
}

/** Does this delivery send a scheduled summary, in either stored shape (`summary`, or `modes` with `onSchedule`)? */
function sendsScheduledSummary(delivery: NcSystemEventDelivery | undefined): boolean {
  return (
    delivery?.mode === 'summary' ||
    (delivery?.mode === 'modes' && delivery.onSchedule !== undefined)
  )
}

/** Throw when a summary was sent and the rule the hub RETURNED is not one. */
export function assertSummaryDeliveryLanded(sent: NcSummaryDeliveryView, saved: NcRule): void {
  const sentSummary = sendsScheduledSummary(sent.systemEventDelivery)
  const savedSummary = sendsScheduledSummary(saved.systemEventDelivery)
  // A hub that does not know the delivery hands back an instant rule: the
  // summary the operator asked for (alone or beside the instant moments) is gone.
  if (sentSummary && !savedSummary) {
    throw new NcSummaryNotKeptError(saved)
  }
}

/** What the editors say when a hub older than `opensOn` (planning#1715) saved a rule without it. */
const NC_OPENS_ON_NOT_KEPT_KEY = 'v2.nc.rules.editor.opensOn.notKept'

const opensOnNotKept = (ruleId: string): string =>
  `hub did not keep opensOn on rule ${ruleId} (the hub is too old)`

/** An event rule was stored without the "Opens on" it was sent with. */
export class NcOpensOnNotKeptError extends NcRuleNotKeptError {
  constructor(rule: NcRule) {
    super(NC_OPENS_ON_NOT_KEPT_KEY, opensOnNotKept(rule.id), rule)
    this.name = 'NcOpensOnNotKeptError'
  }
}

/** The same for a timelapse rule. */
export class NcTimelapseOpensOnNotKeptError extends NcLocalizedError {
  readonly rule: TimelapseRule

  constructor(rule: TimelapseRule) {
    super(NC_OPENS_ON_NOT_KEPT_KEY, opensOnNotKept(rule.id))
    this.name = 'NcTimelapseOpensOnNotKeptError'
    this.rule = rule
  }
}

/** A rule as far as this check reads it. */
export interface NcOpensOnView {
  readonly opensOn?: NotificationOpensOn | undefined
}

function opensOnLanded(sent: NcOpensOnView, saved: NcOpensOnView): boolean {
  return sent.opensOn === undefined || saved.opensOn === sent.opensOn
}

/** Throw when a choice was sent and the rule the hub RETURNED does not hold it. */
export function assertOpensOnLanded(sent: NcOpensOnView, saved: NcRule): void {
  if (!opensOnLanded(sent, saved)) throw new NcOpensOnNotKeptError(saved)
}

export function assertTimelapseOpensOnLanded(sent: NcOpensOnView, saved: TimelapseRule): void {
  if (!opensOnLanded(sent, saved)) throw new NcTimelapseOpensOnNotKeptError(saved)
}

/** The text an editor shows for a failed request: an app error translated, a hub refusal verbatim. */
export function ncErrorText(error: unknown, translate: (key: string) => string): string | null {
  if (error === null || error === undefined) return null
  const key = ncErrorKey(error)
  if (key !== undefined) return translate(key)
  return error instanceof Error ? error.message : String(error)
}
