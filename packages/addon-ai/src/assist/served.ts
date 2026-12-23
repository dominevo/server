/**
 * What people are served with RIGHT NOW: the policy, the profile it names, where text would go.
 *
 * One reading shared by the availability read, the administrator's verdict and every run, so the
 * three can never disagree. Nothing is cached: the profile's address may have been edited since
 * the last call, and the reach is a property of the address.
 */
import {
  type AiAssistLimits,
  AiAssistLanguageSchema,
  type AiAssistPolicy,
  type AiAssistReach,
  type AiAssistVerdict,
  type LlmProfile,
} from '@dominevo/types'
import type { AppleNodeView } from '../apple-profile.js'
import { appleNodeIdOf } from '../kinds/provider-config.js'
import type { AssistPolicyReader } from './policy-store.js'
import { reachOfProfile } from './reach.js'

export interface ServedDeps {
  readonly policy: AssistPolicyReader
  readonly profiles: { getById(id: string): Promise<LlmProfile | null> }
  readonly appleNodes?: Pick<AppleNodeView, 'get'>
}

export type Served =
  | {
      readonly ok: true
      readonly policy: AiAssistPolicy
      readonly profile: LlmProfile
      readonly reach: AiAssistReach
      readonly limits: AiAssistLimits
      /** `null` = the model declares none. */
      readonly languages: readonly string[] | null
    }
  | {
      readonly ok: false
      readonly policy: AiAssistPolicy
      readonly reach: AiAssistReach | null
      readonly blockedBy: NonNullable<AiAssistVerdict['blockedBy']>
    }

interface ModelFacts {
  readonly contextTokens: number | null
  readonly languages: readonly string[] | null
}

/** What the model itself reports. Only a node-hosted Apple model reports anything today. */
function modelFacts(
  profile: LlmProfile,
  nodes: Pick<AppleNodeView, 'get'> | undefined,
): ModelFacts {
  const nodeId = appleNodeIdOf(profile)
  const availability = nodeId === null ? undefined : nodes?.get(nodeId)
  if (availability?.state !== 'available') return { contextTokens: null, languages: null }
  return {
    contextTokens: availability.contextSize,
    languages: availability.languages.filter(
      (tag) => AiAssistLanguageSchema.safeParse(tag).success,
    ),
  }
}

/** Throws when the policy or the profile cannot be read: unknown is never "not configured". */
export async function resolveServed(deps: ServedDeps): Promise<Served> {
  const policy = await deps.policy.read()
  if (policy.profileId === null) return { ok: false, policy, reach: null, blockedBy: 'no-profile' }
  const profile = await deps.profiles.getById(policy.profileId)
  if (profile === null) return { ok: false, policy, reach: null, blockedBy: 'no-profile' }
  const reach = reachOfProfile(profile)
  if (!profile.enabled) return { ok: false, policy, reach, blockedBy: 'profile-disabled' }
  if (reach === 'hub-cloud' && !policy.allowCloud) {
    return { ok: false, policy, reach, blockedBy: 'cloud-not-allowed' }
  }
  const facts = modelFacts(profile, deps.appleNodes)
  return {
    ok: true,
    policy,
    profile,
    reach,
    languages: facts.languages,
    limits: {
      contextTokens: facts.contextTokens,
      maxInputChars: policy.maxInputChars,
      maxOutputChars: policy.maxOutputChars,
      maxBatch: policy.maxBatch,
    },
  }
}

export function verdictOf(served: Served): AiAssistVerdict {
  return served.ok
    ? { reach: served.reach, servedToPeople: true, blockedBy: null }
    : { reach: served.reach, servedToPeople: false, blockedBy: served.blockedBy }
}
