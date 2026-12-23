/**
 * What people are served with RIGHT NOW: the policy, the profile it names, where text would go.
 *
 * One reading shared by the availability read, the administrator's verdict and every run, so the
 * three can never disagree. Nothing is cached: the profile's address may have been edited since
 * the last call, and the reach is a property of the address.
 */
import {
  type AiAssistDestination,
  type AiAssistLimits,
  AiAssistLanguageSchema,
  type AiAssistPolicy,
  type AiAssistReach,
  type AiAssistVerdict,
  type IScopedLogger,
  type LlmProfile,
} from '@dominevo/types'
import type { AppleNodeView } from '../apple-profile.js'
import { appleNodeIdOf } from '../kinds/provider-config.js'
import {
  cloudAllowedFor,
  fingerprintSaltOf,
  policyInForce,
  shownDestinationOf,
  withdrawStaleConsent,
} from './cloud-consent.js'
import type { AssistPolicyAccess } from './policy-store.js'
import { reachOfProfile } from './reach.js'

export interface ServedDeps {
  /** Written to withdraw an online permission whose destination no longer matches, and to mint the fingerprint salt. */
  readonly policy: AssistPolicyAccess
  readonly profiles: { getById(id: string): Promise<LlmProfile | null> }
  readonly logger: IScopedLogger
  readonly appleNodes?: Pick<AppleNodeView, 'get'>
}

export type Served =
  | {
      readonly ok: true
      readonly policy: AiAssistPolicy
      readonly profile: LlmProfile
      readonly reach: AiAssistReach
      readonly destination: AiAssistDestination | null
      readonly limits: AiAssistLimits
      /** `null` = the model declares none. */
      readonly languages: readonly string[] | null
    }
  | {
      readonly ok: false
      readonly policy: AiAssistPolicy
      readonly reach: AiAssistReach | null
      readonly destination: AiAssistDestination | null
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

/**
 * Throws when the policy or the profile cannot be read: unknown is never "not configured".
 *
 * The `policy` it answers with is the one IN FORCE: its `allowCloud` is true only while the stored
 * permission is for where the profile goes now (`cloud-consent.ts`). A permission that is for
 * somewhere else is withdrawn here, by whoever reads first: an administrator, an app or a run.
 */
export async function resolveServed(deps: ServedDeps): Promise<Served> {
  const salt = await fingerprintSaltOf(deps.policy)
  const read = await deps.policy.read()
  const profile = read.profileId === null ? null : await deps.profiles.getById(read.profileId)
  const stored = await withdrawStaleConsent(deps, read, profile, salt)
  const policy = policyInForce(stored, profile, salt)
  const destination = shownDestinationOf(profile, salt)
  if (profile === null) {
    return { ok: false, policy, reach: null, destination, blockedBy: 'no-profile' }
  }
  const reach = reachOfProfile(profile)
  if (!profile.enabled) {
    return { ok: false, policy, reach, destination, blockedBy: 'profile-disabled' }
  }
  if (reach === 'hub-cloud' && !cloudAllowedFor(stored, profile, salt)) {
    return { ok: false, policy, reach, destination, blockedBy: 'cloud-not-allowed' }
  }
  const facts = modelFacts(profile, deps.appleNodes)
  return {
    ok: true,
    policy,
    profile,
    reach,
    destination,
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
    ? {
        reach: served.reach,
        destination: served.destination,
        servedToPeople: true,
        blockedBy: null,
      }
    : {
        reach: served.reach,
        destination: served.destination,
        servedToPeople: false,
        blockedBy: served.blockedBy,
      }
}
