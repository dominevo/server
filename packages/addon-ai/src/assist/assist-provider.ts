/**
 * The `ai-assist` capability provider (planning#1520): what a person may ask of the hub's model.
 *
 * Every method reads its input field by field and never spreads it: a field the contract does
 * not name cannot travel from a caller to the model, a record or a log line through here.
 */
import {
  AI_ASSIST_FEATURE,
  type AiAssistAvailability,
  type CapCaller,
  type IAiAssistProvider,
  type IScopedLogger,
} from '@dominevo/types'
import type { PeopleUsageReader } from '../usage/usage-port.js'
import type { AssistPolicyAccess } from './policy-store.js'
import type { AssistRunner } from './run.js'
import { resolveServed, type ServedDeps, verdictOf } from './served.js'

export interface AssistProviderDeps extends Omit<ServedDeps, 'policy'> {
  readonly policy: AssistPolicyAccess
  readonly runner: AssistRunner
  readonly usage: PeopleUsageReader
  readonly logger: IScopedLogger
}

/** An administrator, or a person who holds the feature. A token and a device hold neither. */
function mayUse(caller: CapCaller): boolean {
  if (caller.deviceBinding !== undefined) return false
  return caller.isAdmin || caller.features?.includes(AI_ASSIST_FEATURE) === true
}

export function createAiAssistProvider(deps: AssistProviderDeps): IAiAssistProvider {
  const getAvailability = async (caller: CapCaller): Promise<AiAssistAvailability> => {
    if (!mayUse(caller)) return { state: 'unavailable', reason: 'hub-not-permitted' }
    try {
      const served = await resolveServed(deps)
      if (!served.ok) return { state: 'unavailable', reason: 'hub-not-configured' }
      return {
        state: 'available',
        reach: served.reach,
        limits: served.limits,
        // The hub checks the answer and asks once more; it cannot prove an endpoint constrains it.
        capabilities: { structured: 'validated', incremental: false, offline: false },
        languages: served.languages === null ? null : [...served.languages],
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
    getPolicy: async () => {
      const served = await resolveServed(deps)
      return { policy: served.policy, verdict: verdictOf(served) }
    },
    setPolicy: async (policy) => {
      await deps.policy.write({
        profileId: policy.profileId,
        allowCloud: policy.allowCloud,
        runsPerMinute: policy.runsPerMinute,
        concurrentPerPerson: policy.concurrentPerPerson,
        dailyTokensPerPerson: policy.dailyTokensPerPerson,
        maxInputChars: policy.maxInputChars,
        maxOutputChars: policy.maxOutputChars,
        maxBatch: policy.maxBatch,
      })
    },
    getPeopleUsage: (window) =>
      deps.usage.rollupPeople({
        ...(window.since !== undefined ? { since: window.since } : {}),
        ...(window.until !== undefined ? { until: window.until } : {}),
      }),
  }
}
