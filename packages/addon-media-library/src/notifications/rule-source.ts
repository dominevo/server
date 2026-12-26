/**
 * Media's `notification-source` provider. The front door (`app-rules`) decides who may ask and which
 * targets they may name; what is checked here is that a rule is the named owner's, that its settings
 * can be used, and that nobody saved in between.
 */
import type {
  ConfigOption,
  INotificationSourceProvider,
  IScopedLogger,
  Locale,
  RuleChangeResult,
  RuleIssue,
  SaveSourceRuleInput,
  SourceRule,
} from '@dominevo/types'
import { z } from 'zod'
import { ReadyConfigSchema } from './record-kinds.js'
import { HOUSE_KIND_ID, PERSONAL_KIND_ID, readyKinds, readySummary } from './rule-kinds.js'
import {
  personalRuleId,
  type ReadyRuleStore,
  type RuleEditResult,
  RuleUnreadableError,
  type StoredRule,
  type UnreadableRule,
} from './rule-store.js'
import { notifyText } from './texts.js'
import type { TokenOf } from './title-tokens.js'

const NOT_FOUND: RuleChangeResult = { status: 'not-found' }
const HOUSE_PREFIX = 'house:'
/** The settings that hold titles: stored by their key, handed out by their token. */
const TITLE_FIELDS = ['titles', 'exceptTitles'] as const

const ISSUE_TEXTS: Readonly<Record<Locale, z.core.$ZodErrorMap>> = {
  en: z.locales.en().localeError,
  it: z.locales.it().localeError,
}

export interface RuleSourceDeps {
  readonly store: ReadyRuleStore
  /** The followed titles a form offers: with a person, only those THAT person may see. */
  readonly titles: (userId: string | undefined, locale: Locale) => Promise<readonly ConfigOption[]>
  /** A throw: could not be read. */
  readonly tokens: () => Promise<TokenOf>
  readonly logger: IScopedLogger
  readonly newId: () => string
}

function titlesIn({ config }: StoredRule): readonly string[] {
  return TITLE_FIELDS.flatMap((field) => config[field])
}

function viewOf(rule: StoredRule, locale: Locale, tokenOf: TokenOf): SourceRule {
  const personal = rule.ownerUserId !== null
  return {
    id: rule.id,
    kindId: personal ? PERSONAL_KIND_ID : HOUSE_KIND_ID,
    name: personal ? notifyText(locale, 'kind.label') : rule.name,
    enabled: rule.enabled,
    ...(rule.delivery !== undefined ? { delivery: rule.delivery } : {}),
    ownerUserId: rule.ownerUserId,
    config: {
      ...rule.config,
      titles: rule.config.titles.map(tokenOf),
      exceptTitles: rule.config.exceptTitles.map(tokenOf),
    },
    rev: rule.rev,
    // None chosen is none, never "all of their devices".
    targets: { kind: 'ids', ids: [...rule.config.targetIds] },
    summary: readySummary(locale, rule.config),
    ...(rule.lastSentAt !== undefined ? { lastSentAt: rule.lastSentAt } : {}),
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
  }
}

function answered(result: RuleEditResult, locale: Locale, tokenOf: TokenOf): RuleChangeResult {
  return result.status === 'not-found'
    ? NOT_FOUND
    : { status: result.status, rule: viewOf(result.rule, locale, tokenOf) }
}

export function createReadyRuleSource(deps: RuleSourceDeps): INotificationSourceProvider {
  const { store: readyRules } = deps

  async function personalRule(userId: string): Promise<{
    readonly rules: readonly StoredRule[]
    readonly unreadable: readonly UnreadableRule[]
  }> {
    const id = personalRuleId(userId)
    try {
      const rule = await readyRules.get(id)
      return { rules: rule === null ? [] : [rule], unreadable: [] }
    } catch (error: unknown) {
      if (!(error instanceof RuleUnreadableError)) throw error
      return { rules: [], unreadable: [{ id, ownerUserId: userId }] }
    }
  }

  /**
   * What the form of a kind offers: the titles its person may see, and the others its rules already
   * hold, which a save must bring back. Those are not named, and hidden and not followed any more read
   * the same.
   */
  function optionsOf(
    offered: readonly ConfigOption[],
    rules: readonly StoredRule[],
    locale: Locale,
    tokenOf: TokenOf,
  ): readonly ConfigOption[] {
    const shown = new Set(offered.map(({ value }) => value))
    const others = new Set(rules.flatMap(titlesIn).filter((title) => !shown.has(title)))
    return [
      ...offered.map((option) => ({ ...option, value: tokenOf(option.value) })),
      ...[...others].map((title) => ({
        value: tokenOf(title),
        label: notifyText(locale, 'option.unseen'),
      })),
    ]
  }

  /**
   * The settings with the stored keys in place of the tokens. An issue for a title that the form would
   * not offer this person: hidden, not followed and made up read the same. One that is in the stored
   * rule already stays.
   */
  async function withStoredTitles(
    { ownerUserId, id, config }: SaveSourceRuleInput,
    locale: Locale,
    tokenOf: TokenOf,
  ): Promise<{ readonly config: Record<string, unknown>; readonly issues: readonly RuleIssue[] }> {
    const named = TITLE_FIELDS.filter((field) => {
      const value = config[field]
      return Array.isArray(value) && value.length > 0
    })
    if (named.length === 0) return { config, issues: [] }
    const stored =
      ownerUserId === null
        ? id === undefined
          ? null
          : await readyRules.get(id)
        : ((await personalRule(ownerUserId)).rules[0] ?? null)
    const offered = await deps.titles(ownerUserId ?? undefined, locale)
    const keyOf = new Map(
      [...offered.map(({ value }) => value), ...(stored === null ? [] : titlesIn(stored))].map(
        (title): [unknown, string] => [tokenOf(title), title],
      ),
    )
    const issues: RuleIssue[] = []
    const next: Record<string, unknown> = { ...config }
    for (const path of named) {
      const tokens: unknown = config[path]
      const keys = Array.isArray(tokens) ? tokens.map((token: unknown) => keyOf.get(token)) : []
      if (keys.includes(undefined)) {
        issues.push({ path, message: notifyText(locale, 'form.titleUnknown') })
      } else next[path] = keys
    }
    return { config: next, issues }
  }

  async function save(input: SaveSourceRuleInput): Promise<RuleChangeResult> {
    const { ownerUserId, id, ifRev, enabled, locale = 'en' } = input
    const personal = input.kindId === PERSONAL_KIND_ID
    if (!personal && input.kindId !== HOUSE_KIND_ID) return NOT_FOUND
    if (personal !== (ownerUserId !== null)) return NOT_FOUND
    if (ownerUserId !== null && id !== personalRuleId(ownerUserId)) return NOT_FOUND
    if (!personal && id !== undefined && !id.startsWith(HOUSE_PREFIX)) return NOT_FOUND
    const tokenOf = await deps.tokens()
    const titled = await withStoredTitles(input, locale, tokenOf)
    if (titled.issues.length > 0) return { status: 'invalid', issues: [...titled.issues] }
    const parsed = ReadyConfigSchema.safeParse(titled.config, { error: ISSUE_TEXTS[locale] })
    const name = personal ? '' : input.name.trim()
    const issues: RuleIssue[] = parsed.success
      ? []
      : parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }))
    if (!personal && name === '') {
      issues.push({ path: 'name', message: notifyText(locale, 'form.nameRequired') })
    }
    if (!parsed.success || issues.length > 0) return { status: 'invalid', issues }
    const { delivery } = input
    const edit = {
      name,
      enabled,
      ...(delivery !== undefined ? { delivery } : {}),
      config: parsed.data,
    }
    if (id === undefined) {
      const created = await readyRules.create(`${HOUSE_PREFIX}${deps.newId()}`, edit)
      return { status: 'saved', rule: viewOf(created, locale, tokenOf) }
    }
    return answered(await readyRules.change(id, ifRev, () => edit), locale, tokenOf)
  }

  return {
    listKinds: async ({ locale = 'en', ownerUserId }) => {
      const tokenOf = await deps.tokens()
      const offered = await deps.titles(ownerUserId, locale)
      const own = ownerUserId === undefined ? [] : (await personalRule(ownerUserId)).rules
      const house = (await readyRules.list()).rules.filter((rule) => rule.ownerUserId === null)
      return readyKinds(locale, {
        personal: optionsOf(offered, own, locale, tokenOf),
        house: optionsOf(offered, house, locale, tokenOf),
      })
    },

    listRules: async ({ kindId, ownerUserId, locale = 'en' }) => {
      const tokenOf = await deps.tokens()
      const read =
        typeof ownerUserId === 'string' ? await personalRule(ownerUserId) : await readyRules.list()
      const kindOf = (id: string): string =>
        id.startsWith(HOUSE_PREFIX) ? HOUSE_KIND_ID : PERSONAL_KIND_ID
      const wanted = ({ id }: { readonly id: string }): boolean =>
        (kindId === undefined || kindOf(id) === kindId) &&
        (ownerUserId !== null || kindOf(id) === HOUSE_KIND_ID)
      const unreadable = read.unreadable.filter(wanted).map((row) => ({
        id: row.id,
        kindId: kindOf(row.id),
        ownerUserId: row.ownerUserId ?? null,
      }))
      return {
        rules: read.rules.filter(wanted).map((rule) => viewOf(rule, locale, tokenOf)),
        ...(unreadable.length > 0 ? { unreadable } : {}),
      }
    },

    saveRule: save,

    setRuleEnabled: async ({ id, enabled, locale = 'en' }) => {
      const tokenOf = await deps.tokens()
      return answered(
        await readyRules.change(id, undefined, ({ name, config }) => ({ name, config, enabled })),
        locale,
        tokenOf,
      )
    },

    deleteRule: async ({ id }) => ((await readyRules.remove(id)) ? { status: 'done' } : NOT_FOUND),

    testRule: async ({ locale = 'en' }) => ({
      status: 'refused',
      code: 'cannot-test',
      message: notifyText(locale, 'cannotTest'),
    }),

    removeUser: async ({ userId }) => {
      const had = await readyRules.remove(personalRuleId(userId))
      deps.logger.info('ready notifications: the rule of a removed person is gone', {
        meta: { userId, had },
      })
      return { status: 'done' }
    },
  }
}
