/**
 * The `ai-assist` capability provider (planning#1520): what a person may ask of the hub's model.
 *
 * Every method reads its input field by field and never spreads it: a field the contract does
 * not name cannot travel from a caller to the model, a record or a log line through here.
 */
import type {
  AiAssistAvailability,
  AiAssistPolicy,
  AiAssistPolicyWrite,
  CapCaller,
  IAiAssistProvider,
} from '@dominevo/types'
import type { PeopleUsageReader } from '../usage/usage-port.js'
import type { OwnMethods } from '../own/own-provider.js'
import { chatOfferOf } from './chat-offer.js'
import { type ChoicesStore, choicesFor, isChoiceAbility, NO_CHOICES } from './choices-store.js'
import {
  type BoundPolicy,
  bindOnlineConsents,
  fingerprintSaltOf,
  revisionOf,
} from './cloud-consent.js'
import { isPersonHere, mayUse } from './may-use.js'
import type { AssistRunner } from './run.js'
import { offeredModelsOf, resolvePolicyView, resolveServedFor, type ServedDeps } from './served.js'

export interface AssistProviderDeps extends ServedDeps {
  readonly runner: AssistRunner
  readonly usage: PeopleUsageReader
  readonly choices: ChoicesStore
  readonly ownMethods: OwnMethods
}

/** The policy, field by field, as an administrator sent it. */
function policyFrom(sent: AiAssistPolicyWrite): AiAssistPolicy {
  return {
    automatic: sent.automatic,
    features: sent.features,
    runsPerMinute: sent.runsPerMinute,
    concurrentPerPerson: sent.concurrentPerPerson,
    dailyTokensPerPerson: sent.dailyTokensPerPerson,
    maxInputChars: sent.maxInputChars,
    maxOutputChars: sent.maxOutputChars,
    maxBatch: sent.maxBatch,
  }
}

export function createAiAssistProvider(deps: AssistProviderDeps): IAiAssistProvider {
  const getAvailability = async (caller: CapCaller): Promise<AiAssistAvailability> => {
    if (!mayUse(caller)) return { state: 'unavailable', reason: 'hub-not-permitted' }
    try {
      const { models, own, policy } = await resolveServedFor(deps, caller)
      // Without a model of the house there is still a conversation for whoever has one of their own.
      const first = models[0] ?? own.models[0]
      if (first === undefined) return { state: 'unavailable', reason: 'hub-not-configured' }
      const chat = chatOfferOf({ models, own, policy })
      return {
        state: 'available',
        // The first of the list is who answers while nothing rests; a run asks before it goes further.
        reach: first.reach,
        limits: first.limits,
        // The hub checks the answer and asks once more; it cannot prove an endpoint constrains it.
        capabilities: { structured: 'validated', incremental: false, offline: false },
        languages: first.languages === null ? null : [...first.languages],
        ...(chat !== null ? { chat } : {}),
      }
    } catch (err) {
      // A read that failed is not "not configured" (D315): the app keeps what it knew and asks again.
      deps.logger.warn('ai-assist availability could not be read', {
        meta: { userId: caller.userId, error: err instanceof Error ? err.name : 'unknown' },
      })
      return { state: 'unknown' }
    }
  }

  /** The ids THIS person may pick now: one of somebody else's account is no model at all. */
  const offeredIds = async (caller: CapCaller): Promise<ReadonlySet<string>> =>
    new Set(offeredModelsOf(await resolveServedFor(deps, caller)).map(({ id }) => id))

  return {
    getAvailability: ({ caller }) => getAvailability(caller),
    generate: (input) => deps.runner.generate(input),
    translate: (input) => deps.runner.translate(input),
    cancel: ({ requestId, caller }) => deps.runner.cancel({ requestId, caller }),
    getChatLooks: async ({ question, caller }) =>
      isPersonHere(caller) ? deps.runner.looks.read(caller.userId, question) : null,
    getHomeConsent: ({ destinationId, caller }) => deps.runner.homeConsent(caller, destinationId),
    answerHomeConsent: ({ destinations, answer, caller }) =>
      deps.runner.answerHomeConsent({ destinations, answer, caller }),
    getChoices: async ({ caller }) => {
      if (!isPersonHere(caller)) return choicesFor(NO_CHOICES, new Set())
      return choicesFor(await deps.choices.read(caller.userId), await offeredIds(caller))
    },
    setChoice: async ({ ability, choice, caller }) => {
      const refused = { status: 'refused', reason: 'model-not-available' } as const
      if (!isPersonHere(caller) || !isChoiceAbility(ability)) return refused
      // Only a conversation has models to pick from.
      if (choice !== 'auto' && (ability !== 'chat' || !(await offeredIds(caller)).has(choice))) {
        return refused
      }
      await deps.choices.setChoice(caller.userId, ability, choice)
      return { status: 'saved' }
    },
    setOwnFirst: async ({ ownFirst, caller }) => {
      if (isPersonHere(caller)) await deps.choices.setOwnFirst(caller.userId, ownFirst)
    },
    ...deps.ownMethods,
    getPolicy: () => resolvePolicyView(deps),
    setPolicy: async (sent) => {
      // An online model is stored with the destination the administrator was shown, while everything
      // its fingerprint covers is still the same, or the save is refused whole.
      const salt = await fingerprintSaltOf(deps.policy)
      const refusals: Extract<BoundPolicy, { ok: false }>[] = []
      // One turn of the store: the profiles are read and the row written with nothing in between.
      await deps.policy.update(async (current) => {
        // The save replaces everything: made on an older read, it would give back what somebody
        // took away since.
        if (revisionOf(current) !== sent.revision) {
          refusals.push({ ok: false, reason: 'policy-changed', models: [] })
          return null
        }
        const bound = await bindOnlineConsents(
          policyFrom(sent),
          sent.onlineDestinations,
          current,
          deps.profiles,
          salt,
          async (profile) => (await deps.accounts?.quotaMissing(profile)) ?? false,
        )
        if (bound.ok) return bound.stored
        refusals.push(bound)
        return null
      })
      const [refused] = refusals
      return refused === undefined
        ? { status: 'saved' }
        : { status: 'refused', reason: refused.reason, models: refused.models }
    },
    getPeopleUsage: (window) =>
      deps.usage.rollupPeople({
        ...(window.since !== undefined ? { since: window.since } : {}),
        ...(window.until !== undefined ? { until: window.until } : {}),
      }),
  }
}
