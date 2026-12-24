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
 * withdrawn from the store once two readings agree on it, not kept dormant: going back to the
 * old address asks again. Until the second reading it is only not in force.
 *
 * A destination is compared by its FINGERPRINT (`fingerprintOf`, the one place it is computed):
 * a keyed digest over the profile, the provider type, the base URL exactly as it is dialed (its
 * user and query included: a gateway may choose its upstream by either) and the extra headers
 * (or by one of those). The key is a random salt this hub keeps in the policy row and never
 * sends, so nobody who is shown a fingerprint can test a guess of a header value against it.
 * The address SHOWN and stored is without credentials, query or fragment, and neither the dialed
 * URL, the shown address nor the fingerprint is written to a log.
 */
import { createHmac, randomBytes } from 'node:crypto'
import {
  type AiAssistDestination,
  AiAssistDestinationSchema,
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

/** The policy as the hub keeps it: what the administrator saved, plus what the switch allowed. */
export const StoredAssistPolicySchema = AiAssistPolicySchema.extend({
  /**
   * `null` = no online destination is allowed, whatever `allowCloud` says. A value of another
   * shape (a row older than fingerprints) is no permission either, and reads as `null`: it must
   * not make the whole policy unreadable, or no save could ever replace it.
   */
  cloudConsent: AiAssistDestinationSchema.nullable().catch(null),
  /** The key of this hub's fingerprints; `null` = none minted yet (a row older than them). */
  fingerprintSalt: z.string().min(1).nullable().default(null),
})
export type StoredAssistPolicy = z.infer<typeof StoredAssistPolicySchema>

/** The key of this hub's fingerprints, minted and stored the first time it is asked for. */
export async function fingerprintSaltOf(policy: AssistPolicyAccess): Promise<string> {
  const existing = (await policy.read()).fingerprintSalt
  if (existing !== null) return existing
  const minted = randomBytes(32).toString('base64url')
  // Whoever gets its turn first mints; everyone after it reads that one.
  const written = await policy.update(async (current) =>
    current.fingerprintSalt === null ? { ...current, fingerprintSalt: minted } : null,
  )
  const stored = written?.fingerprintSalt ?? (await policy.read()).fingerprintSalt
  // A salt that is not in the row would bind permissions nothing could check again.
  if (stored === null) throw new Error('the fingerprint salt was not stored')
  return stored
}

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

/**
 * Everything a permission is bound to, as one opaque value: the profile, its provider type, what
 * is dialed and the extra headers (whatever order they were written in). Keyed by the hub's salt.
 * `dialed` is the base URL as the operator wrote it, user and query included, which is why it
 * goes nowhere but into this digest.
 */
function fingerprintOf(
  salt: string,
  profile: LlmProfile,
  providerType: string,
  dialed: string | null,
): string {
  const headers = Object.entries(extraHeadersOf(httpConnectionOf(profile)) ?? {}).sort(
    ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
  )
  return createHmac('sha256', salt)
    .update(JSON.stringify([profile.id, providerType, dialed, headers]))
    .digest('hex')
}

/** Where a profile sends text; `null` = the hub cannot tell, and nothing is allowed for it. */
export function destinationOf(profile: LlmProfile, salt: string): AiAssistDestination | null {
  const spec = providerTypeOf(profile.providerType ?? '')
  if (spec === null || spec.kind !== profile.kind) return null
  const of = (address: string | null, dialed: string | null): AiAssistDestination => ({
    providerType: spec.type,
    address,
    fingerprint: fingerprintOf(salt, profile, spec.type, dialed),
  })
  if (spec.wire === 'node') {
    const nodeId = appleNodeIdOf(profile)
    return nodeId === null ? null : of(`node:${nodeId}`, `node:${nodeId}`)
  }
  const baseUrl = explicitBaseUrl(httpConnectionOf(profile))
  if (baseUrl === null) {
    // No address of its own: only a type with a fixed endpoint goes somewhere known.
    if (!spec.cloud) return null
    const fixed = spec.defaultBaseUrl ?? null
    return of(fixed === null ? null : addressOf(fixed), fixed)
  }
  const address = addressOf(baseUrl)
  return address === null ? null : of(address, baseUrl)
}

/** What an administrator is shown for a profile; `null` = no profile, or nowhere the hub can name. */
export function shownDestinationOf(
  profile: LlmProfile | null,
  salt: string,
): AiAssistDestination | null {
  return profile === null ? null : destinationOf(profile, salt)
}

/** Whether the stored permission is for where `profile` goes NOW. */
export function cloudAllowedFor(
  stored: StoredAssistPolicy,
  profile: LlmProfile | null,
  salt: string,
): boolean {
  if (!stored.allowCloud || stored.cloudConsent === null || profile === null) return false
  const now = destinationOf(profile, salt)
  return now !== null && now.fingerprint === stored.cloudConsent.fingerprint
}

/** The policy an administrator reads: the switch is on only while its permission is in force. */
export function policyInForce(
  stored: StoredAssistPolicy,
  profile: LlmProfile | null,
  salt: string,
): AiAssistPolicy {
  return policyWithSwitch(stored, cloudAllowedFor(stored, profile, salt))
}

/**
 * The policy read while the destination cannot be computed (a header value the keychain does
 * not serve): the switch reads off, because a permission nobody can check is not in force. The
 * stored permission is not touched.
 */
export function policyWithDestinationUnknown(stored: StoredAssistPolicy): AiAssistPolicy {
  return policyWithSwitch(stored, false)
}

function policyWithSwitch(stored: StoredAssistPolicy, allowCloud: boolean): AiAssistPolicy {
  return {
    profileId: stored.profileId,
    allowCloud,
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
 * only for the destination the administrator was shown (`shownFingerprint`): when the profile is
 * gone, or anything the fingerprint covers differs by now, or nothing was shown, the save is
 * refused whole. A shown destination that is local stores no permission, so the switch reads off
 * again. Throws when the profile cannot be read: nothing is stored then.
 */
export async function bindCloudConsent(
  policy: AiAssistPolicy,
  shownFingerprint: string | null,
  profiles: ProfileById,
  salt: string,
): Promise<BoundPolicy> {
  const none: BoundPolicy = {
    ok: true,
    stored: { ...policy, allowCloud: false, cloudConsent: null, fingerprintSalt: salt },
  }
  if (!policy.allowCloud || policy.profileId === null) return none
  const profile = await profiles.getById(policy.profileId)
  const destination = profile === null ? null : destinationOf(profile, salt)
  if (profile === null || destination === null || shownFingerprint === null) return { ok: false }
  if (destination.fingerprint !== shownFingerprint) return { ok: false }
  if (reachOfProfile(profile) !== 'hub-cloud') return none
  return {
    ok: true,
    stored: { ...policy, allowCloud: true, cloudConsent: destination, fingerprintSalt: salt },
  }
}

export interface StaleConsentDeps {
  readonly policy: AssistPolicyAccess
  readonly profiles: ProfileById
  readonly logger: IScopedLogger
}

/** Whether `profile`, read and present, goes somewhere the stored permission was not given for. */
function goesElsewhere(
  stored: StoredAssistPolicy,
  profile: LlmProfile | null,
  salt: string,
): boolean {
  if (stored.cloudConsent === null || profile === null) return false
  const now = destinationOf(profile, salt)
  return now === null || now.fingerprint !== stored.cloudConsent.fingerprint
}

function sameConsent(a: StoredAssistPolicy, b: StoredAssistPolicy): boolean {
  if (a.cloudConsent === null || b.cloudConsent === null) return false
  return a.profileId === b.profileId && a.cloudConsent.fingerprint === b.cloudConsent.fingerprint
}

/**
 * Withdraws a permission whose destination no longer matches, and answers the policy as it now
 * stands. A permission is work an administrator did, so one reading never destroys it (D49): a
 * read that fails throws before this, a profile that reads as absent withdraws nothing, and a
 * profile that reads as going elsewhere must read so TWICE, against the same permission. Until
 * then the permission is only not in force (`cloudAllowedFor`).
 *
 * The second reading and the write are one turn of the policy store (`update`): a save that
 * answered `saved` is either seen here whole or lands after this, never overwritten by it.
 */
export async function withdrawStaleConsent(
  deps: StaleConsentDeps,
  stored: StoredAssistPolicy,
  profile: LlmProfile | null,
  salt: string,
): Promise<StoredAssistPolicy> {
  if (!goesElsewhere(stored, profile, salt)) return stored
  let confirmed = false
  let withdrawn: StoredAssistPolicy | null
  try {
    withdrawn = await deps.policy.update(async (current) => {
      if (!sameConsent(stored, current) || current.profileId === null) return null
      const again = await deps.profiles.getById(current.profileId)
      if (!goesElsewhere(current, again, salt)) return null
      confirmed = true
      return { ...current, allowCloud: false, cloudConsent: null }
    })
  } catch (err) {
    // A reading that failed is unknown, and says so to the caller; a write that failed leaves the
    // permission not in force either way, and the next read tries again.
    if (!confirmed) throw err
    deps.logger.warn('ai-assist online permission could not be withdrawn', {
      meta: { error: err instanceof Error ? err.name : 'unknown' },
    })
    return stored
  }
  if (withdrawn === null) return stored
  deps.logger.info('ai-assist online permission withdrawn: the profile sends text elsewhere now', {
    meta: { profileId: withdrawn.profileId ?? '' },
  })
  return withdrawn
}
