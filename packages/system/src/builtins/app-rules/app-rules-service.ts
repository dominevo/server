/**
 * `app-rules` (planning#1504, D1244): the one door to the notification rules of every addon.
 * Every access decision is taken HERE, before an addon is called, and an addon's answer is
 * checked again before it is handed on, so an addon that forgets a check opens nothing.
 */
import {
  defaultDelivery,
  forbiddenError,
  type AppRule,
  type AppRuleChangeResult,
  type AppRuleSource,
  type AppRuleSourceStatus,
  type CapCaller,
  type IAppRulesProvider,
  type IScopedLogger,
  type ListSourceRulesInput,
  type Locale,
  type RuleChangeResult,
  type RuleDelivery,
  type RuleKind,
  type SaveSourceRuleInput,
  type SourceRule,
} from '@dominevo/types'
import {
  createDeviceSight,
  judgeDevices,
  type DeviceSight,
  type WhoSeesDevice,
} from './rule-devices.js'
import { NOT_FOUND, refused, type NotFound, type Refused } from './rule-refusals.js'
import {
  askChange,
  readKinds,
  readRules,
  type ItemsRead,
  type RuleSource,
  type SkippedItem,
  type SourceAnswer,
} from './rule-sources.js'
import type { AllNotificationTargetsRead } from '../shared/all-notification-targets.js'
import {
  judgeTargets,
  knownTargetsOf,
  sendsNotShown,
  runningAllAnswered,
  targetOptionsFor,
  targetsNamedBy,
  type TargetChooser,
} from './rule-targets.js'
import {
  mayReadHouseRules,
  mayUseKind,
  ownRules,
  readableHouseRules,
  sourceStatus,
  visibleKinds,
  type RuleView,
  type ShownRule,
} from './rule-visibility.js'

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
  readonly targets: () => Promise<AllNotificationTargetsRead>
  readonly users: () => Promise<readonly AppRulesUser[]>
  readonly whoSeesDevice: WhoSeesDevice
}

type Config = Readonly<Record<string, unknown>>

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

/** Who asks what of which addon, and the devices already looked up for this one question. */
interface Ask {
  readonly caller: CapCaller
  readonly addonId: string
  readonly locale: Locale | undefined
  readonly sight: DeviceSight
}

interface NewRule {
  readonly kindId: string
  readonly ownerUserId: string | undefined
  readonly needs: 'canCreate' | 'canTest'
}

interface NewRuleOf {
  readonly source: RuleSource
  readonly kind: RuleKind
  readonly chooser: TargetChooser
}

function inLocale(locale: Locale | undefined): { readonly locale?: Locale } {
  return locale === undefined ? {} : { locale }
}

/** The ids a stored rule says it sends to; its owner's own devices need no judging. */
function targetIdsOf(rule: SourceRule): readonly string[] {
  return rule.targets.kind === 'ids' ? rule.targets.ids : []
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

/** Said only when it is known: an app that does not know it neither sets nor erases it. */
function deliveryToStore(
  delivery: RuleDelivery | undefined,
): Pick<SaveSourceRuleInput, 'delivery'> {
  return delivery === undefined ? {} : { delivery }
}

interface SourceList {
  readonly status: AppRuleSourceStatus
  readonly rules: readonly ShownRule[]
}

export function createAppRulesProvider(deps: AppRulesDeps): IAppRulesProvider {
  const { logger } = deps

  function askOf(stamped: CapCaller | undefined, addonId: string, locale: Locale | undefined): Ask {
    const sight = createDeviceSight(deps.whoSeesDevice, logger)
    return { caller: principalOf(stamped), addonId, locale, sight }
  }

  async function targetsOrNull(): Promise<AllNotificationTargetsRead | null> {
    try {
      return await deps.targets()
    } catch (error) {
      logger.warn('notification rules: the notification targets cannot be read', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return null
    }
  }

  /** The answer of a change, its rule told like one of `list`: read after the change. */
  async function told(
    { caller }: Pick<Ask, 'caller'>,
    result: RuleChangeResult,
  ): Promise<AppRuleChangeResult> {
    if (result.status !== 'saved' && result.status !== 'conflict') return result
    const { rule } = result
    const read = targetIdsOf(rule).length === 0 ? null : await targetsOrNull()
    return { ...result, rule: { ...rule, ...knownTargetsOf(rule.targets, read, caller) } }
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
    locale: Locale | undefined,
  ): Promise<TargetChooser | Refused> {
    if (ownerUserId === null || ownerUserId === caller.userId) {
      return { ownerUserId, ownerIsAdmin: caller.isAdmin, onBehalf: false }
    }
    if (!caller.isAdmin) return refused('owner-not-allowed', locale)
    const users = await usersOrNull()
    if (users === null) return refused('users-unreadable', locale)
    const owner = users.find((user) => user.id === ownerUserId)
    if (owner === undefined) return refused('unknown-owner', locale)
    return { ownerUserId, ownerIsAdmin: owner.isAdmin, onBehalf: true }
  }

  /** The addon and its kinds, with the form of the person the rule is for. */
  async function load(ask: Ask, ownerUserId: string): Promise<Loaded | Refused> {
    const { caller, addonId, locale } = ask
    if (!caller.isAdmin && ownerUserId !== caller.userId)
      return refused('owner-not-allowed', locale)
    const source = (await deps.sources()).find((candidate) => candidate.addonId === addonId)
    if (source === undefined) return refused('unknown-addon', locale)
    const kinds = await readKinds(source, { ownerUserId, ...inLocale(locale) }, logger)
    if (kinds.status !== 'ok') return refused('unavailable', locale)
    return { source, kinds: kinds.value.items }
  }

  /** The kind of a rule to create or to test, whom it is for, and what that person may use. */
  async function forNew(ask: Ask, input: NewRule): Promise<NewRuleOf | Refused> {
    const { caller, locale } = ask
    const loaded = await load(ask, input.ownerUserId ?? caller.userId)
    if ('status' in loaded) return loaded
    const kind = loaded.kinds.find((candidate) => candidate.kindId === input.kindId)
    if (kind === undefined || !mayUseKind(kind, caller)) return refused('unknown-kind', locale)
    if (!kind[input.needs]) {
      return refused(input.needs === 'canCreate' ? 'cannot-create' : 'cannot-test', locale)
    }
    if (kind.level === 'admin' && input.ownerUserId !== undefined) {
      return refused('owner-not-taken', locale)
    }
    const owner = kind.level === 'admin' ? null : (input.ownerUserId ?? caller.userId)
    const chooser = await chooserFor(caller, owner, locale)
    return 'status' in chooser ? chooser : { source: loaded.source, kind, chooser }
  }

  /** The house rules a person may read, of every kind that lets them. */
  async function houseRulesFor(
    view: RuleView,
    source: RuleSource,
    locale: Locale | undefined,
  ): Promise<SourceAnswer<ItemsRead<ShownRule>>> {
    const { caller, kinds } = view
    const readable = caller.isAdmin ? [] : kinds.filter((kind) => mayReadHouseRules(kind, caller))
    const reads = await Promise.all(
      readable.map(async (kind) => {
        const query = { kindId: kind.kindId, ownerUserId: null, ...inLocale(locale) }
        const read = await readRules(source, query, logger)
        return read.status === 'ok' ? readableHouseRules(view, kind, read.value) : null
      }),
    )
    const answered = reads.filter((read) => read !== null)
    if (answered.length < reads.length) return { status: 'unavailable' }
    return {
      status: 'ok',
      value: {
        items: answered.flatMap((read) => read.items),
        skipped: answered.flatMap((read) => read.skipped),
      },
    }
  }

  function viewOf(ask: Ask, kinds: readonly RuleKind[]): RuleView {
    return { addonId: ask.addonId, kinds, caller: ask.caller, sight: ask.sight, logger }
  }

  /** The rule the caller names, if it exists AND they may see it. */
  async function find(
    ask: Ask,
    id: string,
    ownerUserId: string | undefined,
  ): Promise<FoundRule | Refused | NotFound> {
    const { caller, locale } = ask
    const loaded = await load(ask, caller.userId)
    if ('status' in loaded) return loaded
    const { source, kinds } = loaded
    const view = viewOf(ask, kinds)
    // A rule never saved (one per person) is listed only when its owner is asked for.
    const owned: readonly ListSourceRulesInput[] = caller.isAdmin
      ? [{}, { ownerUserId: ownerUserId ?? caller.userId }]
      : [{ ownerUserId: caller.userId }]
    for (const query of owned) {
      const read = await readRules(source, { ...query, ...inLocale(locale) }, logger)
      if (read.status !== 'ok') return refused('unavailable', locale)
      const { items, skipped } = ownRules(view, read.value)
      const rule = items.find((candidate) => candidate.id === id)
      if (rule !== undefined) {
        const kind = kinds.find((candidate) => candidate.kindId === rule.kindId)
        return { source, kinds, rule, kind }
      }
      // Only what is known to be theirs: of any other id a person learns nothing.
      const broken = skipped.some(
        (item) => item.id === id && (caller.isAdmin || item.raw['ownerUserId'] === caller.userId),
      )
      if (broken) return refused('rule-unreadable', locale)
    }
    const house = await houseRulesFor(view, source, locale)
    if (house.status !== 'ok') return refused('unavailable', locale)
    // A person reads it and changes nothing of it; an administrator found it above.
    const readable = house.value.items.some((rule) => rule.id === id)
    return readable ? refused('read-only', locale) : NOT_FOUND
  }

  /** An answer is handed on only when it is about the rule that was asked for. */
  function checked(
    { source, locale }: { readonly source: RuleSource; readonly locale: Locale | undefined },
    answer: SourceAnswer<RuleChangeResult>,
    expected: {
      readonly id?: string
      readonly kindId: string
      readonly ownerUserId: string | null
    },
  ): RuleChangeResult {
    if (answer.status !== 'ok') return refused('unavailable', locale)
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
    return refused('bad-answer', locale)
  }

  /**
   * The addon stored a target or a device the owner may not use, and the settings it was sent did
   * not name it: put back what was there. A rule that cannot be put back is switched off, so it sends nothing.
   */
  async function undo(source: RuleSource, saved: SourceRule, previous: SourceRule | null) {
    logger.error('notification rules: the addon stored what the owner may not use; undone', {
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
              // Said even when nothing was: an absent one would keep what was just stored.
              delivery: previous.delivery ?? {},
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

  /** An addon of an earlier version stores the rule without `delivery`: the rule then follows its kind. */
  function noteDeliveryLost(
    source: RuleSource,
    asked: SaveSourceRuleInput,
    stored: SourceRule,
  ): void {
    const wanted = asked.delivery?.keepInFrontMin
    if (wanted === undefined || stored.delivery?.keepInFrontMin === wanted) return
    logger.warn('notification rules: the addon did not store how long the rule stays in front', {
      meta: { addonId: source.addonId, ruleId: stored.id, wanted },
    })
  }

  async function store(
    ask: Ask,
    { source, kind, chooser }: NewRuleOf,
    input: SaveSourceRuleInput,
    previous: SourceRule | null,
  ): Promise<RuleChangeResult> {
    const { locale, sight } = ask
    if (sendsNotShown(kind, input.config)) return refused('target-not-allowed', locale)
    const read = await targetsOrNull()
    const stored =
      previous === null
        ? []
        : [...targetIdsOf(previous), ...targetsNamedBy(kind, previous.config, read)]
    const judge = async (
      targetIds: readonly string[],
      config: Config,
    ): Promise<RuleChangeResult | null> => {
      const verdict = judgeTargets(read, chooser, targetIds, stored)
      if (!verdict.ok) return refused(verdict.code, locale)
      return judgeDevices(sight, kind, chooser.ownerUserId, config, locale)
    }
    const before = await judge(targetsNamedBy(kind, input.config, read), input.config)
    if (before !== null) return before
    const answer = await askChange(
      source,
      'saveRule',
      async (provider) => provider.saveRule(input),
      logger,
    )
    const result = checked({ source, locale }, answer, {
      kindId: input.kindId,
      ownerUserId: input.ownerUserId,
      ...(input.id !== undefined ? { id: input.id } : {}),
    })
    if (result.status !== 'saved') return result
    noteDeliveryLost(source, input, result.rule)
    const after = await judge(targetIdsOf(result.rule), result.rule.config)
    if (after === null) return result
    await undo(source, result.rule, previous)
    return after
  }

  /** One addon's part of the list; `null` when it offers this caller nothing. */
  async function listOne(ask: Ask, source: RuleSource, everybody: boolean, mine: boolean) {
    const { caller, addonId, locale } = ask
    const lang = inLocale(locale)
    const owner = { ownerUserId: caller.userId }
    const [kinds, read] = await Promise.all([
      readKinds(source, { ...(everybody ? {} : owner), ...lang }, logger),
      readRules(source, { ...(everybody ? {} : owner), ...lang }, logger),
    ])
    const unavailable: SourceList = { status: { addonId, status: 'unavailable' }, rules: [] }
    if (kinds.status !== 'ok') return unavailable
    // The list shows no form, so the targets do not matter here.
    const visible = visibleKinds(kinds.value, caller, null)
    if (visible === null && !caller.isAdmin) return null
    if (read.status !== 'ok') return unavailable
    const view = viewOf(ask, kinds.value.items)
    const own = ownRules(view, read.value)
    const house = mine ? null : await houseRulesFor(view, source, locale)
    if (house !== null && house.status !== 'ok') return unavailable
    const isTheirs = (ownerUserId: unknown): boolean => !mine || ownerUserId === caller.userId
    const skipped: readonly SkippedItem[] = [
      ...(visible?.skipped ?? []),
      ...own.skipped.filter((item) => isTheirs(item.raw['ownerUserId'] ?? caller.userId)),
      ...(house?.value.skipped ?? []),
    ]
    const rules = [
      ...own.items.filter((rule) => isTheirs(rule.ownerUserId)),
      ...(house?.value.items ?? []),
    ]
    const answer: SourceList = { status: sourceStatus(addonId, skipped, caller), rules }
    return answer
  }

  const provider: IAppRulesProvider = {
    listSources: async ({ caller: stamped, locale, ownerUserId }) => {
      const caller = principalOf(stamped)
      const owner = ownerUserId ?? caller.userId
      const chooser = await chooserFor(caller, owner, locale)
      if ('status' in chooser) {
        if (chooser.code === 'owner-not-allowed') throw forbiddenError(chooser.message)
        throw new Error(chooser.message)
      }
      const [found, read] = await Promise.all([deps.sources(), targetsOrNull()])
      const sources = await Promise.all(
        found.map(async (source): Promise<AppRuleSource | null> => {
          const { addonId } = source
          const answer = await readKinds(
            source,
            { ownerUserId: owner, ...inLocale(locale) },
            logger,
          )
          if (answer.status !== 'ok') return { addonId, status: 'unavailable', kinds: [] }
          const visible = visibleKinds(answer.value, caller, read)
          if (
            !runningAllAnswered(read) &&
            visible?.kinds.some((kind) => !mayUseKind(kind, caller))
          ) {
            logger.warn(
              'notification rules: a kind is shown to its reader without its form, the targets are not all known',
              { meta: { addonId } },
            )
          }
          return visible === null
            ? null
            : {
                ...sourceStatus(addonId, visible.skipped, caller),
                kinds: visible.kinds.map((kind) => ({
                  ...kind,
                  defaultDelivery: defaultDelivery(kind.kindId),
                })),
              }
        }),
      )
      return {
        sources: sources.filter((source) => source !== null),
        targetOptions: targetOptionsFor(read, chooser),
      }
    },

    list: async ({ caller: stamped, addonId, mine = false, locale }) => {
      const caller = principalOf(stamped)
      const everybody = caller.isAdmin && !mine
      const found = (await deps.sources()).filter(
        (source) => addonId === undefined || source.addonId === addonId,
      )
      const sight = createDeviceSight(deps.whoSeesDevice, logger)
      const [users, answers] = await Promise.all([
        everybody ? usersOrNull() : Promise.resolve(null),
        Promise.all(
          found.map((source) =>
            listOne({ caller, addonId: source.addonId, locale, sight }, source, everybody, mine),
          ),
        ),
      ])
      const names = new Map((users ?? []).map((user) => [user.id, user.name]))
      const shown = answers.filter((answer) => answer !== null)
      const namesTargets = shown.some(({ rules: theirs }) =>
        theirs.some(({ targets }) => targets.kind === 'ids' && targets.ids.length > 0),
      )
      const targets = namesTargets ? await targetsOrNull() : null
      const rules = shown.flatMap(({ status, rules: theirs }) =>
        theirs.map((rule): AppRule => {
          const ownerName = rule.ownerUserId === null ? undefined : names.get(rule.ownerUserId)
          return {
            ...rule,
            addonId: status.addonId,
            ...knownTargetsOf(rule.targets, targets, caller),
            ...(ownerName !== undefined ? { ownerName } : {}),
          }
        }),
      )
      return { rules, sources: shown.map(({ status }) => status) }
    },

    save: async ({ caller: stamped, addonId, ownerUserId, locale, ...input }) => {
      const ask = askOf(stamped, addonId, locale)
      const { caller } = ask
      if (input.id === undefined) {
        const { kindId } = input
        const made = await forNew(ask, { kindId, ownerUserId, needs: 'canCreate' })
        if ('status' in made) return made
        const { source, kind, chooser } = made
        const owner = chooser.ownerUserId
        if (kind.cardinality === 'one-per-person' && owner !== null) {
          const existing = await readRules(source, { kindId, ownerUserId: owner }, logger)
          if (existing.status !== 'ok') return refused('unavailable', locale)
          if (existing.value.items.length > 0) return refused('already-exists', locale)
          if (existing.value.skipped.length > 0) return refused('rule-unreadable', locale)
        }
        const rule: SaveSourceRuleInput = {
          kindId,
          ownerUserId: owner,
          name: input.name,
          enabled: input.enabled,
          ...deliveryToStore(input.delivery),
          config: mergeRuleConfig(kind.defaults, input.config),
          ...inLocale(locale),
        }
        return told(ask, await store(ask, made, rule, null))
      }

      const found = await find(ask, input.id, ownerUserId)
      if ('status' in found) return found
      const { source, rule, kind } = found
      if (rule.kindId !== input.kindId) return NOT_FOUND
      if (kind === undefined) return refused('unknown-kind', locale)
      if (rule.readOnly === true) return refused('read-only', locale)
      if (ownerUserId !== undefined && ownerUserId !== rule.ownerUserId) {
        return refused(caller.isAdmin ? 'owner-fixed' : 'owner-not-allowed', locale)
      }
      if (input.ifRev !== undefined && input.ifRev !== rule.rev) {
        return told(ask, { status: 'conflict', rule })
      }
      const chooser = await chooserFor(caller, rule.ownerUserId, locale)
      if ('status' in chooser) return chooser
      const changed: SaveSourceRuleInput = {
        kindId: rule.kindId,
        id: rule.id,
        // What was merged onto: a change stored in between is a conflict, never overwritten.
        ifRev: rule.rev,
        ownerUserId: rule.ownerUserId,
        name: input.name,
        enabled: input.enabled,
        ...deliveryToStore(input.delivery ?? rule.delivery),
        config: mergeRuleConfig(rule.config, input.config),
        ...inLocale(locale),
      }
      return told(ask, await store(ask, { source, kind, chooser }, changed, rule))
    },

    setEnabled: async ({ caller: stamped, addonId, id, enabled, locale }) => {
      const ask = askOf(stamped, addonId, locale)
      const { sight } = ask
      const found = await find(ask, id, undefined)
      if ('status' in found) return found
      const { source, rule, kind } = found
      if (rule.readOnly === true) return refused('read-only', locale)
      if (enabled) {
        // Which devices it names is only known from its kind.
        if (kind === undefined) return refused('unknown-kind', locale)
        const hidden = await judgeDevices(sight, kind, rule.ownerUserId, rule.config, locale)
        if (hidden !== null) return hidden
      }
      const answer = await askChange(
        source,
        'setRuleEnabled',
        async (p) => p.setRuleEnabled({ id, enabled, ...inLocale(locale) }),
        logger,
      )
      return told(ask, checked({ source, locale }, answer, rule))
    },

    delete: async ({ caller: stamped, addonId, id, locale }) => {
      const ask = askOf(stamped, addonId, locale)
      const found = await find(ask, id, undefined)
      if ('status' in found) return found
      const { source, rule } = found
      if (rule.readOnly === true) return refused('read-only', locale)
      const answer = await askChange(
        source,
        'deleteRule',
        async (p) => p.deleteRule({ id, ...inLocale(locale) }),
        logger,
      )
      return told(ask, checked({ source, locale }, answer, rule))
    },

    test: async ({ caller: stamped, addonId, kindId, ownerUserId, config, locale }) => {
      const ask = askOf(stamped, addonId, locale)
      const made = await forNew(ask, { kindId, ownerUserId, needs: 'canTest' })
      if ('status' in made) return made
      const { source, kind, chooser } = made
      const owner = chooser.ownerUserId
      const merged = mergeRuleConfig(kind.defaults, config)
      if (sendsNotShown(kind, merged)) return refused('target-not-allowed', locale)
      const read = await targetsOrNull()
      const verdict = judgeTargets(read, chooser, targetsNamedBy(kind, merged, read), [])
      if (!verdict.ok) return refused(verdict.code, locale)
      const hidden = await judgeDevices(ask.sight, kind, owner, merged, locale)
      if (hidden !== null) return hidden
      const answer = await askChange(
        source,
        'testRule',
        async (p) =>
          p.testRule({ kindId, ownerUserId: owner, config: merged, ...inLocale(locale) }),
        logger,
      )
      return told(ask, checked({ source, locale }, answer, { kindId, ownerUserId: owner }))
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
