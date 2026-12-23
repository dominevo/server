/**
 * What the administrator's "online services" switch allowed (planning#1520): ONE destination.
 *
 * The switch is turned on in front of a profile, and the reach of a profile is a property of the
 * address it dials, which anyone who edits the provider can change afterwards. So the permission
 * is stored with the destination it was given for, and it counts only while the profile still
 * goes there: a local profile pointed at an online address, or an online one pointed at another,
 * is refused until an administrator turns the switch on again. The model is not part of it.
 *
 * The destination holds no secret: the address is kept without credentials, query or fragment,
 * and it is never written to a log.
 */
import { type AiAssistPolicy, AiAssistPolicySchema, type LlmProfile } from '@dominevo/types'
import { z } from 'zod'
import { appleNodeIdOf } from '../kinds/provider-config.js'
import { providerTypeOf } from '../catalog/provider-types.js'
import { explicitBaseUrl, httpConnectionOf } from '../kinds/http-connection.js'
import { reachOfProfile } from './reach.js'

export const CloudDestinationSchema = z.object({
  profileId: z.string(),
  providerType: z.string(),
  /** Where the client knocks; `null` = the provider type's own fixed endpoint. */
  address: z.string().nullable(),
})
export type CloudDestination = z.infer<typeof CloudDestinationSchema>

/** The policy as the hub keeps it: what the administrator saved, plus what the switch allowed. */
export const StoredAssistPolicySchema = AiAssistPolicySchema.extend({
  /** `null` = no online destination is allowed, whatever `allowCloud` says. */
  cloudConsent: CloudDestinationSchema.nullable().default(null),
})
export type StoredAssistPolicy = z.infer<typeof StoredAssistPolicySchema>

/** Scheme, host, port and path of an address, as the client dials it; `null` = it does not parse. */
function addressOf(baseUrl: string): string | null {
  if (/[\s\\]/.test(baseUrl)) return null
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.host === '') return null
  const path = url.pathname.endsWith('/') ? url.pathname.slice(0, -1) : url.pathname
  return `${url.protocol}//${url.host.toLowerCase()}${path}`
}

/** Where a profile sends text; `null` = the hub cannot tell, and nothing is allowed for it. */
export function destinationOf(profile: LlmProfile): CloudDestination | null {
  const spec = providerTypeOf(profile.providerType ?? '')
  if (spec === null || spec.kind !== profile.kind) return null
  const of = (address: string | null): CloudDestination => ({
    profileId: profile.id,
    providerType: spec.type,
    address,
  })
  if (spec.wire === 'node') {
    const nodeId = appleNodeIdOf(profile)
    return nodeId === null ? null : of(`node:${nodeId}`)
  }
  const baseUrl = explicitBaseUrl(httpConnectionOf(profile))
  // No address of its own: only a type with a fixed endpoint goes somewhere known.
  if (baseUrl === null) return spec.cloud ? of(null) : null
  const address = addressOf(baseUrl)
  return address === null ? null : of(address)
}

function sameDestination(a: CloudDestination, b: CloudDestination): boolean {
  return a.profileId === b.profileId && a.providerType === b.providerType && a.address === b.address
}

/** Whether the stored permission is for where `profile` goes NOW. */
export function cloudAllowedFor(stored: StoredAssistPolicy, profile: LlmProfile | null): boolean {
  if (!stored.allowCloud || stored.cloudConsent === null || profile === null) return false
  const now = destinationOf(profile)
  return now !== null && sameDestination(stored.cloudConsent, now)
}

/** The policy an administrator reads: the switch is on only while its permission is in force. */
export function policyInForce(
  stored: StoredAssistPolicy,
  profile: LlmProfile | null,
): AiAssistPolicy {
  return {
    profileId: stored.profileId,
    allowCloud: cloudAllowedFor(stored, profile),
    runsPerMinute: stored.runsPerMinute,
    concurrentPerPerson: stored.concurrentPerPerson,
    dailyTokensPerPerson: stored.dailyTokensPerPerson,
    maxInputChars: stored.maxInputChars,
    maxOutputChars: stored.maxOutputChars,
    maxBatch: stored.maxBatch,
  }
}

export interface ProfileById {
  getById(id: string): Promise<LlmProfile | null>
}

/**
 * What to store for a policy an administrator saved. The switch is a permission only for an
 * online destination the hub can name: a profile that is local, gone or unplaced stores none, so
 * the switch reads off again. Throws when the profile cannot be read: nothing is stored then.
 */
export async function bindCloudConsent(
  policy: AiAssistPolicy,
  profiles: ProfileById,
): Promise<StoredAssistPolicy> {
  const none: StoredAssistPolicy = { ...policy, allowCloud: false, cloudConsent: null }
  if (!policy.allowCloud || policy.profileId === null) return none
  const profile = await profiles.getById(policy.profileId)
  if (profile === null || reachOfProfile(profile) !== 'hub-cloud') return none
  const destination = destinationOf(profile)
  return destination === null ? none : { ...policy, allowCloud: true, cloudConsent: destination }
}
