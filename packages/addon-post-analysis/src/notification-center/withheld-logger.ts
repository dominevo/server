/**
 * What the log says of a personal rule with a service condition (planning#1662, D1301): whether it
 * fired is its owner's to know, and a log has many readers.
 *
 * A line that names such a rule is not written when it only tells what the rule did (`debug`,
 * `info`). A problem (`warn`, `error`) is written without saying whose rule it is about. One neutral
 * line per evaluation says that the outcome was withheld (`evaluate-and-enqueue.ts`).
 *
 * While a delivery of such a rule runs, no line that only tells what happens is written, whatever it
 * names ({@link deliverWithheld}): a step of the sending does not always know its rule.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { IScopedLogger, LogExtras, NcRule } from '@dominevo/types'
import type { NcOutboxEntry } from './outbox.js'
import { isPersonallyGated, WITHHELD_REASON } from './service-value-privacy.js'

type Named = Pick<NcRule, 'id' | 'name'>

/** The rule of the delivery that is running, when what it does is one person's to know. */
const delivering = new AsyncLocalStorage<Named>()

/** Run the delivery of this row; the log says of it what it says of its rule. */
export function deliverWithheld<T>(
  {
    ruleId,
    payload,
  }: Pick<NcOutboxEntry, 'ruleId'> & {
    readonly payload: Pick<NcOutboxEntry['payload'], 'gateOwner' | 'ruleName'>
  },
  deliver: () => T,
): T {
  if (payload.gateOwner === undefined) return deliver()
  return delivering.run({ id: ruleId, name: payload.ruleName }, deliver)
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !(value instanceof Error)
}

/** Row ids, window keys and cooldown keys are built on the id of their rule. */
function names(value: unknown, rule: Named): boolean {
  if (typeof value === 'string') return value.includes(rule.id)
  if (Array.isArray(value)) return value.some((item) => names(item, rule))
  return isPlainObject(value) && Object.values(value).some((item) => names(item, rule))
}

function without(value: unknown, rules: readonly Named[]): unknown {
  if (typeof value === 'string') {
    return rules.some(({ id, name }) => value.includes(id) || value.includes(name))
      ? WITHHELD_REASON
      : value
  }
  if (Array.isArray(value)) return value.map((item) => without(item, rules))
  if (!isPlainObject(value)) return value
  return metaWithout(value, rules)
}

function metaWithout(
  meta: Readonly<Record<string, unknown>>,
  rules: readonly Named[],
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(meta).map(([key, value]) => [key, without(value, rules)]),
  )
}

/** `rules` is asked at every line: a rule may get or lose its condition while the hub runs. */
export function withheldLogger(
  inner: IScopedLogger,
  rules: () => readonly NcRule[],
): IScopedLogger {
  const namedBy = (extras: LogExtras | undefined): readonly Named[] => {
    const delivered = delivering.getStore()
    if (delivered !== undefined) return [delivered]
    if (extras?.meta === undefined) return []
    return rules().filter((rule) => isPersonallyGated(rule) && names(extras.meta, rule))
  }
  const told =
    (level: 'debug' | 'info') =>
    (message: string, extras?: LogExtras): void => {
      if (namedBy(extras).length === 0) inner[level](message, extras)
    }
  const problem =
    (level: 'warn' | 'error') =>
    (message: string, extras?: LogExtras): void => {
      const named = namedBy(extras)
      if (named.length === 0 || extras?.meta === undefined) return inner[level](message, extras)
      inner[level](message, { ...extras, meta: metaWithout(extras.meta, named) })
    }
  return {
    debug: told('debug'),
    info: told('info'),
    warn: problem('warn'),
    error: problem('error'),
    child: (scope) => withheldLogger(inner.child(scope), rules),
    withTags: (tags) => withheldLogger(inner.withTags(tags), rules),
  }
}
