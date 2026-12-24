/**
 * The `notification-source` providers as the front door reads them: each named by the addon that
 * registered it, every call bounded, every answer checked against the contract. An addon that does
 * not answer, or answers something else, is `unavailable`; it never holds the others back and is
 * never read as "no rules" (D315).
 */
import {
  RuleChangeResultSchema,
  RuleKindSchema,
  SourceRuleSchema,
  type INotificationSourceProvider,
  type IScopedLogger,
  type ListRuleKindsInput,
  type ListSourceRulesInput,
  type RuleChangeResult,
  type RuleKind,
  type SourceRule,
} from '@dominevo/types'
import { z } from 'zod'
import { settleSourcesWithTimeout } from '../shared/settle-sources.js'

export const RULE_SOURCE_READ_TIMEOUT_MS = 5_000
export const RULE_SOURCE_CHANGE_TIMEOUT_MS = 10_000

export const NOTIFICATION_SOURCE_CAP = 'notification-source'

/** One addon that offers rules; `provider` is null while the addon is not running. */
export interface RuleSource {
  readonly addonId: string
  readonly provider: INotificationSourceProvider | null
}

/** What a source answered, or that it did not. */
export type SourceAnswer<T> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'unavailable' }

/**
 * Every addon that offers rules: the registered providers, plus the addons in `declared` (their
 * manifest names the capability) that have none registered now, because they are off or crashed.
 * A registry key of another node reads `<addonId>@<nodeId>`; the hub's own copy wins.
 */
export function ruleSourcesOf(
  entries: readonly (readonly [string, INotificationSourceProvider])[],
  declared: readonly string[],
): readonly RuleSource[] {
  const byAddon = new Map<string, INotificationSourceProvider | null>()
  const hubFirst = entries.toSorted(([a], [b]) => Number(a.includes('@')) - Number(b.includes('@')))
  for (const [key, provider] of hubFirst) {
    const at = key.indexOf('@')
    const addonId = at === -1 ? key : key.slice(0, at)
    if (!byAddon.has(addonId)) byAddon.set(addonId, provider)
  }
  for (const addonId of declared) if (!byAddon.has(addonId)) byAddon.set(addonId, null)
  return [...byAddon]
    .map(([addonId, provider]) => ({ addonId, provider }))
    .toSorted((a, b) => a.addonId.localeCompare(b.addonId))
}

async function ask<T>(
  source: RuleSource,
  verb: string,
  call: (provider: INotificationSourceProvider) => Promise<unknown>,
  schema: z.ZodType<T>,
  timeoutMs: number,
  logger: IScopedLogger,
): Promise<SourceAnswer<T>> {
  const { provider, addonId } = source
  if (provider === null) return { status: 'unavailable' }
  const [settled] = await settleSourcesWithTimeout(
    [[addonId, async () => [schema.parse(await call(provider))]]],
    timeoutMs,
  )
  const result = settled?.[1]
  if (result?.ok === true && result.value.length === 1) {
    const [value] = result.value
    if (value !== undefined) return { status: 'ok', value }
  }
  logger.warn('notification rules: the addon did not answer', {
    meta: {
      addonId,
      verb,
      error: result?.ok === false ? result.error.message : 'no answer',
    },
  })
  return { status: 'unavailable' }
}

export function readKinds(
  source: RuleSource,
  input: ListRuleKindsInput,
  logger: IScopedLogger,
): Promise<SourceAnswer<readonly RuleKind[]>> {
  return ask(
    source,
    'listKinds',
    (provider) => Promise.resolve(provider.listKinds(input)),
    z.array(RuleKindSchema),
    RULE_SOURCE_READ_TIMEOUT_MS,
    logger,
  )
}

export function readRules(
  source: RuleSource,
  input: ListSourceRulesInput,
  logger: IScopedLogger,
): Promise<SourceAnswer<readonly SourceRule[]>> {
  return ask(
    source,
    'listRules',
    (provider) => Promise.resolve(provider.listRules(input)),
    z.array(SourceRuleSchema),
    RULE_SOURCE_READ_TIMEOUT_MS,
    logger,
  )
}

export function askChange(
  source: RuleSource,
  verb: string,
  call: (provider: INotificationSourceProvider) => Promise<unknown>,
  logger: IScopedLogger,
): Promise<SourceAnswer<RuleChangeResult>> {
  return ask(source, verb, call, RuleChangeResultSchema, RULE_SOURCE_CHANGE_TIMEOUT_MS, logger)
}
