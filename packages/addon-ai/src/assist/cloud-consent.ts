/**
 * What the administrator's "online services" switch allowed (planning#1520): ONE destination.
 *
 * The switch is turned on in front of a profile, and the reach of a profile is a property of the
 * address it dials, which anyone who edits the provider can change afterwards. So the permission
 * is stored with the destination it was given for, and it counts only while the profile still
 * goes there: a local profile pointed at an online address, or an online one pointed at another,
 * is refused until an administrator turns the switch on again. The model is not part of it.
 *
 * A permission is given only for the destination the administrator was SHOWN (the read's
 * `verdict.destination`, echoed by the save), and one whose destination no longer matches is
 * withdrawn from the store, not kept dormant: going back to the old address asks again.
 *
 * The destination holds no secret: the address is kept without credentials, query or fragment,
 * the extra headers (a gateway may choose its upstream by one) are kept as a digest of their names
 * and values, and none of it is written to a log.
 */
import { createHash } from 'node:crypto'
import {
  type AiAssistDestination,
  type AiAssistPolicy,
  AiAssistPolicySchema,
  type IScopedLogger,
  type LlmProfile,
} from '@dominevo/types'
import { z } from 'zod'
import { appleNodeIdOf } from '../kinds/provider-config.js'
import { providerTypeOf } from '../catalog/provider-types.js'
import { explicitBaseUrl, extraHeadersOf, httpConnectionOf } from '../kinds/http-connection.js'
import type { AssistPolicyAccess } from './policy-store.js'
import { reachOfProfile } from './reach.js'

export const CloudDestinationSchema = z.object({
  profileId: z.string(),
  providerType: z.string(),
  /** Where the client knocks; `null` = the provider type's own endpoint, when the hub cannot name it. */
  address: z.string().nullable(),
  /** SHA-256 of the extra headers' names and values; `null` = the profile sends none. */
  headersDigest: z.string().nullable().default(null),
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

/** The extra headers as one digest, whatever order they were written in; `null` = none. */
function headersDigestOf(profile: LlmProfile): string | null {
  const headers = extraHeadersOf(httpConnectionOf(profile))
  if (headers === undefined) return null
  const sorted = Object.entries(headers).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex')
}

/** Where a profile sends text; `null` = the hub cannot tell, and nothing is allowed for it. */
export function destinationOf(profile: LlmProfile): CloudDestination | null {
  const spec = providerTypeOf(profile.providerType ?? '')
  if (spec === null || spec.kind !== profile.kind) return null
  const of = (address: string | null): CloudDestination => ({
    profileId: profile.id,
    providerType: spec.type,
    address,
    headersDigest: headersDigestOf(profile),
  })
  if (spec.wire === 'node') {
    const nodeId = appleNodeIdOf(profile)
    return nodeId === null ? null : of(`node:${nodeId}`)
  }
  const baseUrl = explicitBaseUrl(httpConnectionOf(profile))
  if (baseUrl === null) {
    // No address of its own: only a type with a fixed endpoint goes somewhere known.
    if (!spec.cloud) return null
    return of(spec.defaultBaseUrl === undefined ? null : addressOf(spec.defaultBaseUrl))
  }
  const address = addressOf(baseUrl)
  return address === null ? null : of(address)
}

function sameDestination(a: CloudDestination, b: CloudDestination): boolean {
  return (
    a.profileId === b.profileId &&
    a.providerType === b.providerType &&
    a.address === b.address &&
    a.headersDigest === b.headersDigest
  )
}

/** The part of a destination an administrator is shown. */
function shown(destination: CloudDestination): AiAssistDestination {
  return { providerType: destination.providerType, address: destination.address }
}

/** What an administrator is shown for a profile; `null` = no profile, or nowhere the hub can name. */
export function shownDestinationOf(profile: LlmProfile | null): AiAssistDestination | null {
  const destination = profile === null ? null : destinationOf(profile)
  return destination === null ? null : shown(destination)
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

export type BoundPolicy =
  | { readonly ok: true; readonly stored: StoredAssistPolicy }
  /** The switch was on for a destination that is not where the profile goes now. */
  | { readonly ok: false }

/**
 * What to store for a policy an administrator saved, or a refusal. The switch is a permission
 * only for the destination the administrator was shown (`shownTo`): when the profile is gone, or
 * goes somewhere else by now, or nothing was shown, the save is refused whole. A shown
 * destination that is local stores no permission, so the switch reads off again. Throws when the
 * profile cannot be read: nothing is stored then.
 */
export async function bindCloudConsent(
  policy: AiAssistPolicy,
  shownTo: AiAssistDestination | null,
  profiles: ProfileById,
): Promise<BoundPolicy> {
  const none: BoundPolicy = {
    ok: true,
    stored: { ...policy, allowCloud: false, cloudConsent: null },
  }
  if (!policy.allowCloud || policy.profileId === null) return none
  const profile = await profiles.getById(policy.profileId)
  const destination = profile === null ? null : destinationOf(profile)
  if (profile === null || destination === null || shownTo === null) return { ok: false }
  const now = shown(destination)
  if (now.providerType !== shownTo.providerType || now.address !== shownTo.address) {
    return { ok: false }
  }
  if (reachOfProfile(profile) !== 'hub-cloud') return none
  return { ok: true, stored: { ...policy, allowCloud: true, cloudConsent: destination } }
}

export interface StaleConsentDeps {
  readonly policy: AssistPolicyAccess
  readonly profiles: ProfileById
  readonly logger: IScopedLogger
}

/** Whether `profile`, read and present, goes somewhere the stored permission was not given for. */
function goesElsewhere(stored: StoredAssistPolicy, profile: LlmProfile | null): boolean {
  if (stored.cloudConsent === null || profile === null) return false
  const now = destinationOf(profile)
  return now === null || !sameDestination(stored.cloudConsent, now)
}

function sameConsent(a: StoredAssistPolicy, b: StoredAssistPolicy): boolean {
  if (a.cloudConsent === null || b.cloudConsent === null) return false
  return a.profileId === b.profileId && sameDestination(a.cloudConsent, b.cloudConsent)
}

/**
 * Withdraws a permission whose destination no longer matches, and answers the policy as it now
 * stands. A permission is work an administrator did, so one reading never destroys it (D49): a
 * read that fails throws before this, a profile that reads as absent withdraws nothing, and a
 * profile that reads as going elsewhere must read so TWICE, against the same permission. Until
 * then the permission is only not in force (`cloudAllowedFor`).
 */
export async function withdrawStaleConsent(
  deps: StaleConsentDeps,
  stored: StoredAssistPolicy,
  profile: LlmProfile | null,
): Promise<StoredAssistPolicy> {
  if (!goesElsewhere(stored, profile)) return stored
  const again = await deps.policy.read()
  if (!sameConsent(stored, again) || again.profileId === null) return stored
  if (!goesElsewhere(again, await deps.profiles.getById(again.profileId))) return stored
  const withdrawn: StoredAssistPolicy = { ...again, allowCloud: false, cloudConsent: null }
  try {
    await deps.policy.write(withdrawn)
  } catch (err) {
    // Not in force either way; the next read tries again.
    deps.logger.warn('ai-assist online permission could not be withdrawn', {
      meta: { error: err instanceof Error ? err.name : 'unknown' },
    })
    return stored
  }
  deps.logger.info('ai-assist online permission withdrawn: the profile sends text elsewhere now', {
    meta: { profileId: again.profileId },
  })
  return withdrawn
}
