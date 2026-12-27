/**
 * The `ai-assist` capability provider (planning#1520): what a person may ask of the hub's model.
 *
 * Every method reads its input field by field and never spreads it: a field the contract does
 * not name cannot travel from a caller to the model, a record or a log line through here.
 */
import { type AiAssistAvailability, type CapCaller, type IAiAssistProvider } from '@dominevo/types'
import type { PeopleUsageReader } from '../usage/usage-port.js'
import { chatOfferOf, streamsFromHub } from './chat-offer.js'
import { bindCloudConsent, fingerprintSaltOf } from './cloud-consent.js'
import { isPersonHere, mayUse } from './may-use.js'
import type { AssistRunner } from './run.js'
import { resolvePolicyView, resolveServed, type ServedDeps } from './served.js'

export interface AssistProviderDeps extends ServedDeps {
  readonly runner: AssistRunner
  readonly usage: PeopleUsageReader
  /** Whether any profile in use on this hub sees pictures. Throws when that cannot be read. */
  readonly seesPictures: () => Promise<boolean>
}

export function createAiAssistProvider(deps: AssistProviderDeps): IAiAssistProvider {
  const getAvailability = async (caller: CapCaller): Promise<AiAssistAvailability> => {
    if (!mayUse(caller)) return { state: 'unavailable', reason: 'hub-not-permitted' }
    try {
      const served = await resolveServed(deps)
      if (!served.ok) return { state: 'unavailable', reason: 'hub-not-configured' }
      const chat =
        served.chatDestination !== null && streamsFromHub(served.profile)
          ? chatOfferOf({
              destination: served.chatDestination,
              maxInputChars: served.limits.maxInputChars,
              maxOutputChars: served.limits.maxOutputChars,
              seesPictures: await deps.seesPictures(),
            })
          : null
      return {
        state: 'available',
        reach: served.reach,
        limits: served.limits,
        // The hub checks the answer and asks once more; it cannot prove an endpoint constrains it.
        capabilities: { structured: 'validated', incremental: false, offline: false },
        languages: served.languages === null ? null : [...served.languages],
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

  return {
    getAvailability: ({ caller }) => getAvailability(caller),
    generate: (input) => deps.runner.generate(input),
    translate: (input) => deps.runner.translate(input),
    cancel: ({ requestId, caller }) => deps.runner.cancel({ requestId, caller }),
    getChatLooks: async ({ question, caller }) =>
      isPersonHere(caller) ? deps.runner.looks.read(caller.userId, question) : null,
    getHomeConsent: ({ caller }) => deps.runner.homeConsent(caller),
    answerHomeConsent: async ({ destinationId, answer, caller }) =>
      deps.runner.answerHomeConsent({ destinationId, answer, caller }),
    getPolicy: () => resolvePolicyView(deps),
    setPolicy: async (policy) => {
      // The switch is stored as a permission for the destination the administrator was shown,
      // while everything its fingerprint covers is still the same, or the save is refused whole.
      const salt = await fingerprintSaltOf(deps.policy)
      let refused = false
      // One turn of the store: the profile is read and the row written with nothing in between.
      await deps.policy.update(async () => {
        const bound = await bindCloudConsent(
          {
            profileId: policy.profileId,
            allowCloud: policy.allowCloud,
            runsPerMinute: policy.runsPerMinute,
            concurrentPerPerson: policy.concurrentPerPerson,
            dailyTokensPerPerson: policy.dailyTokensPerPerson,
            maxInputChars: policy.maxInputChars,
            maxOutputChars: policy.maxOutputChars,
            maxBatch: policy.maxBatch,
          },
          policy.cloudDestination === null ? null : policy.cloudDestination.fingerprint,
          deps.profiles,
          salt,
        )
        refused = !bound.ok
        return bound.ok ? bound.stored : null
      })
      return refused ? { status: 'refused', reason: 'destination-changed' } : { status: 'saved' }
    },
    getPeopleUsage: (window) =>
      deps.usage.rollupPeople({
        ...(window.since !== undefined ? { since: window.since } : {}),
        ...(window.until !== undefined ? { until: window.until } : {}),
      }),
  }
}
