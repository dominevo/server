/**
 * `app-rules` (planning#1504, D1244): the one door to the notification rules of every addon.
 * Every access decision is taken HERE, before an addon is called, and an addon's answer is
 * checked again before it is handed on, so an addon that forgets a check opens nothing.
 */
import {
  forbiddenError,
  type AppRule,
  type AppRuleSource,
  type AppRuleSourceStatus,
  type CapCaller,
  type IAppRulesProvider,
  type IScopedLogger,
  type ListSourceRulesInput,
  type NotificationTargetsRead,
  type RuleChangeResult,
  type RuleKind,
  type SaveSourceRuleInput,
  type SourceRule,
} from '@dominevo/types'
import {
  askChange,
  readKinds,
  readRules,
  type RuleSource,
  type SourceAnswer,
} from './rule-sources.js'
import {
  judgeTargets,
  targetOptionsFor,
  targetsNamedBy,
  type TargetChooser,
} from './rule-targets.js'

export interface AppRulesUser {
  readonly id: string
  readonly name: string
  readonly isAdmin: boolean
}

export interface AppRulesDeps {
  readonly logger: IScopedLogger
  /** Every addon that offers rules, the ones that are not running included. */
  readonly sources: () => Promise<readonly RuleSource[]>
  /** Every notification target as it is now. A throw is "could not be read". */
  readonly targets: () => Promise<NotificationTargetsRead>
  readonly users: () => Promise<readonly AppRulesUser[]>
}

type Refused = Extract<RuleChangeResult, { status: 'refused' }>
type Config = Readonly<Record<string, unknown>>

const REFUSALS = {
  unavailable:
    'The add-on did not answer. The change may or may not be stored: read the list before trying again.',
  'unknown-addon': 'No add-on with this id offers rules.',
  'unknown-kind': 'This kind of rule does not exist, or you may not use it.',
  'cannot-create': 'Rules of this kind cannot be created.',
  'already-exists': 'There is already a rule of this kind for this person.',
  'cannot-test': 'Rules of this kind cannot be tested.',
  'read-only': 'This rule cannot be changed.',
  'owner-not-allowed': 'Only an administrator may name another person.',
  'owner-fixed': 'A rule does not change owner.',
  'owner-not-taken': 'A rule of this kind belongs to nobody.',
  'unknown-owner': 'This person does not exist.',
  'users-unreadable': 'The list of people cannot be read right now; try again in a moment.',
  'target-not-allowed': 'A chosen notification target is not one this person may use.',
  'targets-unreadable': 'The notification targets cannot be read right now; try again in a moment.',
  'bad-answer': 'The add-on gave an answer that does not belong to this rule.',
} as const
type RefusalCode = keyof typeof REFUSALS

function refused(code: RefusalCode): Refused {
  return { status: 'refused', code, message: REFUSALS[code] }
}

const NOT_FOUND: RuleChangeResult = { status: 'not-found' }

/**
 * The person or administrator behind the call. A device credential, a share link and a token that
 * is no person carry no feature list (or a device binding), and are refused whatever they ask.
 */
function principalOf(caller: CapCaller | undefined): CapCaller {
  if (caller === undefined || caller.userId === '') throw forbiddenError('sign in first')
  if (caller.deviceBinding !== undefined) {
    throw forbiddenError('a device credential does not reach notification rules')
  }
  if (!caller.isAdmin && caller.features === undefined) {
    throw forbiddenError('only a signed-in person reaches notification rules')
  }
  return caller
}

function mayUseKind(kind: RuleKind, caller: CapCaller): boolean {
  if (caller.isAdmin) return true
  if (kind.level !== 'personal') return false
  return kind.feature === undefined || (caller.features ?? []).includes(kind.feature)
}

/**
 * `patch` over `base`, by top-level key: an absent key keeps its value, `null` removes it. The ONE
 * place a saved config is merged, so a client that cannot draw a field cannot erase it.
 */
export function mergeRuleConfig(base: Config, patch: Config): Record<string, unknown> {
  return Object.fromEntries([
    ...Object.entries(base).filter(([key]) => !Object.hasOwn(patch, key)),
    ...Object.entries(patch).filter(([, value]) => value !== null),
  ])
}

interface Loaded {
  readonly source: RuleSource
  readonly kinds: readonly RuleKind[]
}

interface FoundRule extends Loaded {
  readonly rule: SourceRule
  /** Absent only for an administrator: the addon no longer lists the rule's kind. */
  readonly kind: RuleKind | undefined
}

export function createAppRulesProvider(deps: AppRulesDeps): IAppRulesProvider {
  const { logger } = deps

  async function targetsOrNull(): Promise<NotificationTargetsRead | null> {
    try {
      return await deps.targets()
    } catch (error) {
      logger.warn('notification rules: the notification targets cannot be read', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return null
    }
  }

  async function usersOrNull(): Promise<readonly AppRulesUser[] | null> {
    try {
      return await deps.users()
    } catch (error) {
      logger.warn('notification rules: the list of people cannot be read', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return null
    }
  }

  async function chooserFor(
    caller: CapCaller,
    ownerUserId: string | null,
  ): Promise<TargetChooser | Refused> {
    if (ownerUserId === null || ownerUserId === caller.userId) {
      return { ownerUserId, ownerIsAdmin: caller.isAdmin, onBehalf: false }
    }
    if (!caller.isAdmin) return refused('owner-not-allowed')
    const users = await usersOrNull()
    if (users === null) return refused('users-unreadable')
    const owner = users.find((user) => user.id === ownerUserId)
    if (owner === undefined) return refused('unknown-owner')
    return { ownerUserId, ownerIsAdmin: owner.isAdmin, onBehalf: true }
  }

  /** The rules of one addon this caller may see. */
  function visibleRules(
    source: RuleSource,
    kinds: readonly RuleKind[],
    rules: readonly SourceRule[],
    caller: CapCaller,
  ): readonly SourceRule[] {
    if (caller.isAdmin) return rules
    const visible = rules.filter((rule) => {
      const kind = kinds.find((candidate) => candidate.kindId === rule.kindId)
      if (rule.ownerUserId !== caller.userId) return false
      if (kind === undefined) {
        logger.warn('notification rules: a rule of a kind the addon no longer lists is left out', {
          meta: { addonId: source.addonId, ruleId: rule.id, kindId: rule.kindId },
        })
        return false
      }
      return mayUseKind(kind, caller)
    })
    const foreign = rules.filter((rule) => rule.ownerUserId !== caller.userId).length
    if (foreign > 0) {
      logger.error('notification rules: the addon answered rules of somebody else; left out', {
        meta: { addonId: source.addonId, count: foreign },
      })
    }
    return visible
  }

  async function load(addonId: string): Promise<Loaded | Refused> {
    const source = (await deps.sources()).find((candidate) => candidate.addonId === addonId)
    if (source === undefined) return refused('unknown-addon')
    const kinds = await readKinds(source, {}, logger)
    if (kinds.status !== 'ok') return refused('unavailable')
    return { source, kinds: kinds.value }
  }

  /** The rule the caller names, if it exists AND is theirs to change. */
  async function find(
    caller: CapCaller,
    addonId: string,
    id: string,
    ownerUserId: string | undefined,
  ): Promise<FoundRule | RuleChangeResult> {
    const loaded = await load(addonId)
    if ('status' in loaded) return loaded
    const { source, kinds } = loaded
    // A rule never saved (one per person) is listed only when its owner is asked for.
    const queries: readonly ListSourceRulesInput[] = caller.isAdmin
      ? [{}, { ownerUserId: ownerUserId ?? caller.userId }]
      : [{ ownerUserId: caller.userId }]
    for (const query of queries) {
      const rules = await readRules(source, query, logger)
      if (rules.status !== 'ok') return refused('unavailable')
      const rule = visibleRules(source, kinds, rules.value, caller).find((r) => r.id === id)
      if (rule !== undefined) {
        const kind = kinds.find((candidate) => candidate.kindId === rule.kindId)
        return { source, kinds, rule, kind }
      }
    }
    return NOT_FOUND
  }

  /** An answer is handed on only when it is about the rule that was asked for. */
  function checked(
    source: RuleSource,
    answer: SourceAnswer<RuleChangeResult>,
    expected: {
      readonly id?: string
      readonly kindId: string
      readonly ownerUserId: string | null
    },
  ): RuleChangeResult {
    if (answer.status !== 'ok') return refused('unavailable')
    const result = answer.value
    if (result.status !== 'saved' && result.status !== 'conflict') return result
    const { rule } = result
    if (
      rule.ownerUserId === expected.ownerUserId &&
      rule.kindId === expected.kindId &&
      (expected.id === undefined || rule.id === expected.id)
    ) {
      return result
    }
    logger.error('notification rules: the addon answered another rule; not handed on', {
      meta: { addonId: source.addonId, asked: expected.id ?? 'new' },
    })
    return refused('bad-answer')
  }

  /**
   * The addon stored a target the owner may not use and its form did not say so: put back what was
   * there. A rule that cannot be put back is switched off, so it sends nothing.
   */
  async function undo(source: RuleSource, saved: SourceRule, previous: SourceRule | null) {
    logger.error('notification rules: the addon stored a target the owner may not use; undone', {
      meta: { addonId: source.addonId, ruleId: saved.id },
    })
    const answer = await askChange(
      source,
      'undo',
      async (provider) =>
        previous === null || previous.rev === 0
          ? provider.deleteRule({ id: saved.id })
          : provider.saveRule({
              kindId: previous.kindId,
              id: previous.id,
              ifRev: saved.rev,
              ownerUserId: previous.ownerUserId,
              name: previous.name,
              enabled: previous.enabled,
              config: previous.config,
            }),
      logger,
    )
    if (answer.status === 'ok' && ['saved', 'done'].includes(answer.value.status)) return
    const off = await askChange(
      source,
      'setRuleEnabled',
      async (provider) => provider.setRuleEnabled({ id: saved.id, enabled: false }),
      logger,
    )
    logger.error('notification rules: the previous rule could not be put back', {
      meta: {
        addonId: source.addonId,
        ruleId: saved.id,
        switchedOff: off.status === 'ok' && ['saved', 'done'].includes(off.value.status),
      },
    })
  }

  async function store(
    source: RuleSource,
    kind: RuleKind,
    chooser: TargetChooser,
    input: SaveSourceRuleInput,
    previous: SourceRule | null,
  ): Promise<RuleChangeResult> {
    const read = await targetsOrNull()
    const stored =
      previous === null
        ? []
        : [...previous.targetIds, ...targetsNamedBy(kind, previous.config, read)]
    const verdict = judgeTargets(read, chooser, targetsNamedBy(kind, input.config, read), stored)
    if (!verdict.ok) return refused(verdict.code)
    const answer = await askChange(
      source,
      'saveRule',
      async (provider) => provider.saveRule(input),
      logger,
    )
    const result = checked(source, answer, {
      kindId: input.kindId,
      ownerUserId: input.ownerUserId,
      ...(input.id !== undefined ? { id: input.id } : {}),
    })
    if (result.status !== 'saved') return result
    const after = judgeTargets(read, chooser, result.rule.targetIds, stored)
    if (after.ok) return result
    await undo(source, result.rule, previous)
    return refused(after.code)
  }

  const provider: IAppRulesProvider = {
    listSources: async ({ caller: stamped, locale, ownerUserId }) => {
      const caller = principalOf(stamped)
      const chooser = await chooserFor(caller, ownerUserId ?? caller.userId)
      if ('status' in chooser) {
        if (chooser.code === 'owner-not-allowed') throw forbiddenError(chooser.message)
        throw new Error(chooser.message)
      }
      const [found, read] = await Promise.all([deps.sources(), targetsOrNull()])
      const sources = await Promise.all(
        found.map(async (source): Promise<AppRuleSource | null> => {
          const { addonId } = source
          const kinds = await readKinds(source, locale === undefined ? {} : { locale }, logger)
          if (kinds.status !== 'ok') return { addonId, status: 'unavailable', kinds: [] }
          const usable = kinds.value.filter((kind) => mayUseKind(kind, caller))
          return usable.length === 0 ? null : { addonId, status: 'ok', kinds: usable }
        }),
      )
      return {
        sources: sources.filter((source) => source !== null),
        targetOptions: targetOptionsFor(read, chooser),
      }
    },

    list: async ({ caller: stamped, addonId, mine, locale }) => {
      const caller = principalOf(stamped)
      const everybody = caller.isAdmin && mine !== true
      const found = (await deps.sources()).filter(
        (source) => addonId === undefined || source.addonId === addonId,
      )
      const query: ListSourceRulesInput = {
        ...(everybody ? {} : { ownerUserId: caller.userId }),
        ...(locale === undefined ? {} : { locale }),
      }
      const [users, answers] = await Promise.all([
        everybody ? usersOrNull() : Promise.resolve(null),
        Promise.all(
          found.map(async (source) => {
            const [kinds, rules] = await Promise.all([
              readKinds(source, {}, logger),
              readRules(source, query, logger),
            ])
            return { source, kinds, rules }
          }),
        ),
      ])
      const names = new Map((users ?? []).map((user) => [user.id, user.name]))
      const statuses: AppRuleSourceStatus[] = []
      const rules: AppRule[] = []
      for (const { source, kinds, rules: read } of answers) {
        if (kinds.status !== 'ok' || read.status !== 'ok') {
          statuses.push({ addonId: source.addonId, status: 'unavailable' })
          continue
        }
        statuses.push({ addonId: source.addonId, status: 'ok' })
        for (const rule of visibleRules(source, kinds.value, read.value, caller)) {
          if (mine === true && rule.ownerUserId !== caller.userId) continue
          const ownerName = rule.ownerUserId === null ? undefined : names.get(rule.ownerUserId)
          rules.push({
            ...rule,
            addonId: source.addonId,
            ...(ownerName !== undefined ? { ownerName } : {}),
          })
        }
      }
      return { rules, sources: statuses }
    },

    save: async ({ caller: stamped, addonId, ownerUserId, ...input }) => {
      const caller = principalOf(stamped)
      if (input.id === undefined) {
        const loaded = await load(addonId)
        if ('status' in loaded) return loaded
        const { source, kinds } = loaded
        const kind = kinds.find((candidate) => candidate.kindId === input.kindId)
        if (kind === undefined || !mayUseKind(kind, caller)) return refused('unknown-kind')
        if (!kind.canCreate) return refused('cannot-create')
        if (kind.level === 'admin' && ownerUserId !== undefined) return refused('owner-not-taken')
        const owner = kind.level === 'admin' ? null : (ownerUserId ?? caller.userId)
        const chooser = await chooserFor(caller, owner)
        if ('status' in chooser) return chooser
        if (kind.cardinality === 'one-per-person' && owner !== null) {
          const existing = await readRules(
            source,
            { kindId: kind.kindId, ownerUserId: owner },
            logger,
          )
          if (existing.status !== 'ok') return refused('unavailable')
          if (existing.value.length > 0) return refused('already-exists')
        }
        return store(
          source,
          kind,
          chooser,
          {
            kindId: kind.kindId,
            ownerUserId: owner,
            name: input.name,
            enabled: input.enabled,
            config: mergeRuleConfig(kind.defaults, input.config),
          },
          null,
        )
      }

      const found = await find(caller, addonId, input.id, ownerUserId)
      if ('status' in found) return found
      const { source, rule, kind } = found
      if (rule.kindId !== input.kindId) return NOT_FOUND
      if (kind === undefined) return refused('unknown-kind')
      if (rule.readOnly === true) return refused('read-only')
      if (ownerUserId !== undefined && ownerUserId !== rule.ownerUserId) {
        return refused(caller.isAdmin ? 'owner-fixed' : 'owner-not-allowed')
      }
      if (input.ifRev !== undefined && input.ifRev !== rule.rev) return { status: 'conflict', rule }
      const chooser = await chooserFor(caller, rule.ownerUserId)
      if ('status' in chooser) return chooser
      return store(
        source,
        kind,
        chooser,
        {
          kindId: rule.kindId,
          id: rule.id,
          // What was merged onto: a change stored in between is a conflict, never overwritten.
          ifRev: rule.rev,
          ownerUserId: rule.ownerUserId,
          name: input.name,
          enabled: input.enabled,
          config: mergeRuleConfig(rule.config, input.config),
        },
        rule,
      )
    },

    setEnabled: async ({ caller: stamped, addonId, id, enabled }) => {
      const caller = principalOf(stamped)
      const found = await find(caller, addonId, id, undefined)
      if ('status' in found) return found
      const { source, rule } = found
      if (rule.readOnly === true) return refused('read-only')
      if (enabled && !caller.isAdmin && rule.targetIds.length > 0) {
        const chooser = await chooserFor(caller, rule.ownerUserId)
        if ('status' in chooser) return chooser
        const verdict = judgeTargets(await targetsOrNull(), chooser, rule.targetIds, rule.targetIds)
        if (!verdict.ok) return refused(verdict.code)
      }
      const answer = await askChange(
        source,
        'setRuleEnabled',
        async (p) => p.setRuleEnabled({ id, enabled }),
        logger,
      )
      return checked(source, answer, rule)
    },

    delete: async ({ caller: stamped, addonId, id }) => {
      const caller = principalOf(stamped)
      const found = await find(caller, addonId, id, undefined)
      if ('status' in found) return found
      const { source, rule } = found
      if (rule.readOnly === true) return refused('read-only')
      const answer = await askChange(
        source,
        'deleteRule',
        async (p) => p.deleteRule({ id }),
        logger,
      )
      return checked(source, answer, rule)
    },

    test: async ({ caller: stamped, addonId, kindId, ownerUserId, config }) => {
      const caller = principalOf(stamped)
      const loaded = await load(addonId)
      if ('status' in loaded) return loaded
      const { source, kinds } = loaded
      const kind = kinds.find((candidate) => candidate.kindId === kindId)
      if (kind === undefined || !mayUseKind(kind, caller)) return refused('unknown-kind')
      if (!kind.canTest) return refused('cannot-test')
      if (kind.level === 'admin' && ownerUserId !== undefined) return refused('owner-not-taken')
      const owner = kind.level === 'admin' ? null : (ownerUserId ?? caller.userId)
      const chooser = await chooserFor(caller, owner)
      if ('status' in chooser) return chooser
      const merged = mergeRuleConfig(kind.defaults, config)
      const read = await targetsOrNull()
      const verdict = judgeTargets(read, chooser, targetsNamedBy(kind, merged, read), [])
      if (!verdict.ok) return refused(verdict.code)
      const answer = await askChange(
        source,
        'testRule',
        async (p) => p.testRule({ kindId, ownerUserId: owner, config: merged }),
        logger,
      )
      return checked(source, answer, { kindId, ownerUserId: owner })
    },

    removeUser: async ({ userId }) => {
      const answers = await Promise.all(
        (await deps.sources()).map(async (source) => ({
          addonId: source.addonId,
          answer: await askChange(
            source,
            'removeUser',
            async (p) => p.removeUser({ userId }),
            logger,
          ),
        })),
      )
      const unavailable = answers
        .filter(({ answer }) => answer.status !== 'ok' || answer.value.status === 'refused')
        .map(({ addonId }) => addonId)
      if (unavailable.length > 0) {
        logger.warn('notification rules of a deleted person may remain', {
          meta: { userId, addons: unavailable },
        })
      }
      return { unavailable }
    },
  }
  return provider
}
