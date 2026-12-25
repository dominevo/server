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
import { type ReadyConfig, ReadyConfigSchema } from './record-kinds.js'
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

const NOT_FOUND: RuleChangeResult = { status: 'not-found' }
const HOUSE_PREFIX = 'house:'

const ISSUE_TEXTS: Readonly<Record<Locale, z.core.$ZodErrorMap>> = {
  en: z.locales.en().localeError,
  it: z.locales.it().localeError,
}

export interface RuleSourceDeps {
  readonly store: ReadyRuleStore
  /** The followed titles a form offers: with a person, only those THAT person may see. */
  readonly titles: (userId: string | undefined, locale: Locale) => Promise<readonly ConfigOption[]>
  readonly logger: IScopedLogger
  readonly newId: () => string
}

function viewOf(rule: StoredRule, locale: Locale): SourceRule {
  const personal = rule.ownerUserId !== null
  return {
    id: rule.id,
    kindId: personal ? PERSONAL_KIND_ID : HOUSE_KIND_ID,
    name: personal ? notifyText(locale, 'kind.label') : rule.name,
    enabled: rule.enabled,
    ownerUserId: rule.ownerUserId,
    config: { ...rule.config },
    rev: rule.rev,
    // None chosen is none, never "all of their devices".
    targets: { kind: 'ids', ids: [...rule.config.targetIds] },
    summary: readySummary(locale, rule.config),
    ...(rule.lastSentAt !== undefined ? { lastSentAt: rule.lastSentAt } : {}),
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
  }
}

function answered(result: RuleEditResult, locale: Locale): RuleChangeResult {
  return result.status === 'not-found'
    ? NOT_FOUND
    : { status: result.status, rule: viewOf(result.rule, locale) }
}

export function createReadyRuleSource(deps: RuleSourceDeps): INotificationSourceProvider {
  const { store } = deps

  async function personalRule(userId: string): Promise<{
    readonly rules: readonly StoredRule[]
    readonly unreadable: readonly UnreadableRule[]
  }> {
    const id = personalRuleId(userId)
    try {
      const rule = await store.get(id)
      return { rules: rule === null ? [] : [rule], unreadable: [] }
    } catch (error: unknown) {
      if (!(error instanceof RuleUnreadableError)) throw error
      return { rules: [], unreadable: [{ id, ownerUserId: userId }] }
    }
  }

  /**
   * The titles a save adds that the form would not offer this person. Hidden, not followed and made up
   * read the same. One that is in the stored rule already stays: a follow may have ended since.
   */
  async function unseenTitles(
    ownerUserId: string | null,
    id: string | undefined,
    config: ReadyConfig,
    locale: Locale,
  ): Promise<readonly RuleIssue[]> {
    if (config.titles.length + config.exceptTitles.length === 0) return []
    const stored =
      ownerUserId === null
        ? id === undefined
          ? null
          : await store.get(id)
        : (await personalRule(ownerUserId)).rules[0]
    const fine = new Set([
      ...(await deps.titles(ownerUserId ?? undefined, locale)).map(({ value }) => value),
      ...(stored?.config.titles ?? []),
      ...(stored?.config.exceptTitles ?? []),
    ])
    return (['titles', 'exceptTitles'] as const)
      .filter((field) => config[field].some((title) => !fine.has(title)))
      .map((path) => ({ path, message: notifyText(locale, 'form.titleUnknown') }))
  }

  async function save(input: SaveSourceRuleInput): Promise<RuleChangeResult> {
    const { ownerUserId, id, ifRev, enabled, locale = 'en' } = input
    const personal = input.kindId === PERSONAL_KIND_ID
    if (!personal && input.kindId !== HOUSE_KIND_ID) return NOT_FOUND
    if (personal !== (ownerUserId !== null)) return NOT_FOUND
    if (ownerUserId !== null && id !== personalRuleId(ownerUserId)) return NOT_FOUND
    if (!personal && id !== undefined && !id.startsWith(HOUSE_PREFIX)) return NOT_FOUND
    const parsed = ReadyConfigSchema.safeParse(input.config, { error: ISSUE_TEXTS[locale] })
    const name = personal ? '' : input.name.trim()
    const issues: RuleIssue[] = parsed.success
      ? []
      : parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }))
    if (!personal && name === '') {
      issues.push({ path: 'name', message: notifyText(locale, 'form.nameRequired') })
    }
    if (!parsed.success || issues.length > 0) return { status: 'invalid', issues }
    const unseen = await unseenTitles(ownerUserId, id, parsed.data, locale)
    if (unseen.length > 0) return { status: 'invalid', issues: [...unseen] }
    const edit = { name, enabled, config: parsed.data }
    if (id === undefined) {
      const created = await store.create(`${HOUSE_PREFIX}${deps.newId()}`, edit)
      return { status: 'saved', rule: viewOf(created, locale) }
    }
    return answered(await store.change(id, ifRev, () => edit), locale)
  }

  return {
    listKinds: async ({ locale = 'en', ownerUserId }) =>
      readyKinds(locale, await deps.titles(ownerUserId, locale)),

    listRules: async ({ kindId, ownerUserId, locale = 'en' }) => {
      const read =
        typeof ownerUserId === 'string' ? await personalRule(ownerUserId) : await store.list()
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
        rules: read.rules.filter(wanted).map((rule) => viewOf(rule, locale)),
        ...(unreadable.length > 0 ? { unreadable } : {}),
      }
    },

    saveRule: save,

    setRuleEnabled: async ({ id, enabled, locale = 'en' }) =>
      answered(
        await store.change(id, undefined, ({ name, config }) => ({ name, config, enabled })),
        locale,
      ),

    deleteRule: async ({ id }) => ((await store.remove(id)) ? { status: 'done' } : NOT_FOUND),

    testRule: async ({ locale = 'en' }) => ({
      status: 'refused',
      code: 'cannot-test',
      message: notifyText(locale, 'cannotTest'),
    }),

    removeUser: async ({ userId }) => {
      const had = await store.remove(personalRuleId(userId))
      deps.logger.info('ready notifications: the rule of a removed person is gone', {
        meta: { userId, had },
      })
      return { status: 'done' }
    },
  }
}
