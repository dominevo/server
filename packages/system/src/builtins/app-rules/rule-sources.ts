/**
 * The `notification-source` providers as the front door reads them: each named by the addon that
 * registered it, every call bounded, every answer checked against the contract. An addon that does
 * not answer, or answers something else, is `unavailable`; it never holds the others back and is
 * never read as "no rules" (D315). Kinds and rules are read ONE BY ONE: one that cannot be read is
 * left out, logged and counted, and costs nothing but itself.
 */
import {
  RuleChangeResultSchema,
  RuleKindSchema,
  SourceRuleSchema,
  UnreadableSourceRuleSchema,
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

/** A kind or a rule that could not be read. */
export interface SkippedItem {
  readonly id?: string
  /** The outline of what was answered: for judging whom it concerns, never handed on. */
  readonly raw: Readonly<Record<string, unknown>>
}

export interface ItemsRead<T> {
  readonly items: readonly T[]
  readonly skipped: readonly SkippedItem[]
}

function outlineOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
    ? Object.fromEntries(Object.entries(value))
    : {}
}

/** Each item by its own schema. */
function readEach<T>(
  source: RuleSource,
  what: 'kind' | 'rule',
  answered: readonly unknown[],
  schema: z.ZodType<T>,
  logger: IScopedLogger,
): ItemsRead<T> {
  const items: T[] = []
  const skipped: SkippedItem[] = []
  for (const value of answered) {
    const parsed = schema.safeParse(value)
    if (parsed.success) {
      items.push(parsed.data)
      continue
    }
    const raw = outlineOf(value)
    const id = raw[what === 'kind' ? 'kindId' : 'id']
    skipped.push({ raw, ...(typeof id === 'string' && id !== '' ? { id } : {}) })
    logger.warn(`notification rules: a ${what} of an addon cannot be read and is left out`, {
      meta: {
        addonId: source.addonId,
        id,
        fields: parsed.error.issues.map((issue) => issue.path.join('.')),
      },
    })
  }
  return { items, skipped }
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

export async function readKinds(
  source: RuleSource,
  input: ListRuleKindsInput,
  logger: IScopedLogger,
): Promise<SourceAnswer<ItemsRead<RuleKind>>> {
  const answer = await ask(
    source,
    'listKinds',
    (provider) => Promise.resolve(provider.listKinds(input)),
    z.array(z.unknown()),
    RULE_SOURCE_READ_TIMEOUT_MS,
    logger,
  )
  if (answer.status !== 'ok') return answer
  return { status: 'ok', value: readEach(source, 'kind', answer.value, RuleKindSchema, logger) }
}

const RuleListOutline = z.object({
  rules: z.array(z.unknown()),
  unreadable: z.array(z.unknown()).optional(),
})

export async function readRules(
  source: RuleSource,
  input: ListSourceRulesInput,
  logger: IScopedLogger,
): Promise<SourceAnswer<ItemsRead<SourceRule>>> {
  const answer = await ask(
    source,
    'listRules',
    (provider) => Promise.resolve(provider.listRules(input)),
    RuleListOutline,
    RULE_SOURCE_READ_TIMEOUT_MS,
    logger,
  )
  if (answer.status !== 'ok') return answer
  const { items, skipped } = readEach(source, 'rule', answer.value.rules, SourceRuleSchema, logger)
  const named = (answer.value.unreadable ?? []).map((value): SkippedItem => {
    const parsed = UnreadableSourceRuleSchema.safeParse(value)
    return parsed.success ? { id: parsed.data.id, raw: { ...parsed.data } } : { raw: {} }
  })
  if (named.length > 0) {
    logger.warn('notification rules: an addon cannot read some of its stored rules', {
      meta: { addonId: source.addonId, ruleIds: named.map((item) => item.id) },
    })
  }
  return { status: 'ok', value: { items, skipped: [...skipped, ...named] } }
}

export function askChange(
  source: RuleSource,
  verb: string,
  call: (provider: INotificationSourceProvider) => Promise<unknown>,
  logger: IScopedLogger,
): Promise<SourceAnswer<RuleChangeResult>> {
  return ask(source, verb, call, RuleChangeResultSchema, RULE_SOURCE_CHANGE_TIMEOUT_MS, logger)
}
