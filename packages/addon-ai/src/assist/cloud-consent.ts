/**
 * What an administrator allowed online for people (planning#1520, #1665): per profile, ONE
 * destination.
 *
 * An online profile is put in an Automatic list in front of where it goes, and the reach of a
 * profile is a property of the address it dials, which anyone who edits the provider can change
 * afterwards. So the permission is stored with the destination it was given for, and it counts only
 * while the profile still goes there: a local profile pointed at an online address, or an online
 * one pointed at another, is refused until an administrator adds it again. The model is not part
 * of it.
 *
 * A permission is given only for the destination the administrator was SHOWN (the read's
 * `verdict.profiles[].destination`, echoed by the save), and one whose destination no longer
 * matches is withdrawn from the store, and its profile from the lists, once two readings agree on
 * it, not kept dormant: going back to the old address asks again. Until the second reading it is
 * only not in force.
 *
 * A destination is compared by its FINGERPRINT (`fingerprintOf`, the one place it is computed):
 * a keyed digest over the profile, the provider type, the base URL exactly as it is dialed (its
 * user and query included: a gateway may choose its upstream by either) and the extra headers
 * (or by one of those). The key is a random salt this hub keeps in the policy row and never
 * sends, so nobody who is shown a fingerprint can test a guess of a header value against it.
 * The address SHOWN and stored is without credentials, query or fragment, and neither the dialed
 * URL, the shown address nor the fingerprint is written to a log.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto'
import {
  AI_CHOICE_ABILITIES,
  type AiAssistDestination,
  AiAssistDestinationSchema,
  type AiAssistPolicy,
  AiAssistPolicySchema,
  type AiAssistPolicyWriteResult,
  type AiChoiceAbility,
  type AiModelRef,
  abilityIsOn,
  type IScopedLogger,
  instanceOfRef,
  type LlmProfile,
} from '@dominevo/types'
import { z } from 'zod'
import { providerTypeOf } from '../catalog/provider-types.js'
import {
  explicitBaseUrl,
  extraHeadersOf,
  httpConnectionOf,
  missingHeaderOf,
} from '../kinds/http-connection.js'
import { appleNodeIdOf } from '../kinds/provider-config.js'
import { AI_ADDON_ID } from './model-ids.js'
import type { AssistPolicyAccess } from './policy-store.js'
import { reachOfProfile } from './reach.js'

/** The policy as the hub keeps it: what the administrator saved, plus what was allowed online. */
export const StoredAssistPolicySchema = AiAssistPolicySchema.extend({
  /**
   * Per model, the online destination an administrator was shown and allowed. No entry, or one
   * that is not readable (`null`), is no permission: it must not make the whole policy unreadable,
   * or no save could ever replace it.
   */
  onlineConsents: z.record(z.string(), AiAssistDestinationSchema.nullable().catch(null)).catch({}),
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

/**
 * {@link destinationOf} without the throw: `unknown` while a header value of the profile's provider
 * cannot be read, because the fingerprint covers the values.
 */
export type ReadDestination =
  | { readonly known: true; readonly destination: AiAssistDestination | null }
  | { readonly known: false }

export function readDestinationOf(profile: LlmProfile, salt: string): ReadDestination {
  if (missingHeaderOf(httpConnectionOf(profile)) !== null) return { known: false }
  return { known: true, destination: destinationOf(profile, salt) }
}

/** Whether the stored permission of a profile is for where it goes NOW. */
export function onlineAllowedFor(
  stored: StoredAssistPolicy,
  ref: AiModelRef,
  now: AiAssistDestination | null,
): boolean {
  const allowed = stored.onlineConsents[ref] ?? null
  return now !== null && allowed !== null && now.fingerprint === allowed.fingerprint
}

/** The policy as an administrator saved it, without what the hub keeps beside it. */
export function policyOf(stored: StoredAssistPolicy): AiAssistPolicy {
  return AiAssistPolicySchema.parse(stored)
}

/** Names what is stored now, permissions included: another save, or a withdrawal, changes it. */
export function revisionOf(stored: StoredAssistPolicy): string {
  return createHash('sha256')
    .update(JSON.stringify([policyOf(stored), stored.onlineConsents]))
    .digest('hex')
}

/** Whether a profile's account is for its free quota only without one declared. Throws when unread. */
export type QuotaMissing = (profile: LlmProfile) => Promise<boolean>

export interface ProfileById {
  getById(id: string): Promise<LlmProfile | null>
}

/** The profile a stored reference names; `null` = it is gone, or another addon's. */
export async function profileOfRef(
  profiles: ProfileById,
  ref: AiModelRef,
): Promise<LlmProfile | null> {
  const id = instanceOfRef(ref, AI_ADDON_ID)
  return id === null ? null : profiles.getById(id)
}

export type BoundPolicy =
  | { readonly ok: true; readonly stored: StoredAssistPolicy }
  | {
      readonly ok: false
      readonly reason: Extract<AiAssistPolicyWriteResult, { status: 'refused' }>['reason']
      readonly models: AiModelRef[]
    }

type Refusal = Extract<BoundPolicy, { ok: false }>['reason']

/** Said in this order: a page repairs the first one before the others mean anything. */
const REFUSALS = [
  'profile-missing',
  'ability-off',
  'quota-not-declared',
  'online-not-shown',
  'destination-changed',
] as const satisfies readonly Refusal[]

/** The abilities this build knows whose Automatic list names a model. */
export function listsOf(
  automatic: AiAssistPolicy['automatic'],
  ref: AiModelRef,
): AiChoiceAbility[] {
  return AI_CHOICE_ABILITIES.filter((ability) => (automatic[ability] ?? []).includes(ref))
}

interface Bound {
  readonly refusal: Refusal | null
  readonly consent: AiAssistDestination | null
}

/** One listed model, as the save has it and as it stood. */
interface Entry {
  readonly profile: LlmProfile | null
  /** The lists it was not in before. None = the save leaves it where it was. */
  readonly entering: readonly AiChoiceAbility[]
  readonly shown: AiAssistDestination | undefined
  readonly before: AiAssistDestination | null
  readonly quotaMissing: boolean
}

function bindOne(entry: Entry, salt: string): Bound {
  const { profile, entering, shown, before, quotaMissing } = entry
  const refused = (refusal: Refusal): Bound => ({ refusal, consent: null })
  if (profile === null) return refused('profile-missing')
  // Both keep a model OUT of a list. One that is in already is passed over when people ask, and must
  // not stand in the way of a save that takes a permission back.
  if (entering.some((ability) => !abilityIsOn(profile.abilities, ability)))
    return refused('ability-off')
  if (entering.length > 0 && quotaMissing) return refused('quota-not-declared')
  if (reachOfProfile(profile) !== 'hub-cloud') return { refusal: null, consent: null }
  // Not named and not entering: what was allowed stays exactly that, and is compared on every use.
  if (entering.length === 0 && shown === undefined) return { refusal: null, consent: before }
  const now = readDestinationOf(profile, salt)
  if (!now.known) {
    // Nobody could be shown a destination nobody can compute. What was allowed stays as it was:
    // it is not in force until the secret can be read, and compared then.
    return before === null ? refused('online-not-shown') : { refusal: null, consent: before }
  }
  if (shown === undefined) return refused('online-not-shown')
  if (now.destination === null || now.destination.fingerprint !== shown.fingerprint) {
    return refused('destination-changed')
  }
  return { refusal: null, consent: now.destination }
}

/**
 * What to store for a policy an administrator saved, or a refusal of the whole of it. An online
 * profile enters a list only with the destination the administrator was SHOWN, while everything its
 * fingerprint covers is still the same. One that was in the list already and is not named keeps the
 * permission it had, or none: a save about something else allows nothing new. A list under a word this build does not know is kept as it
 * is, with what was allowed for it: nothing here could check it. Throws when a profile cannot be read: nothing is stored then.
 */
export async function bindOnlineConsents(
  policy: AiAssistPolicy,
  shown: Readonly<Record<string, AiAssistDestination>>,
  current: StoredAssistPolicy,
  profiles: ProfileById,
  salt: string,
  quotaMissing: QuotaMissing,
): Promise<BoundPolicy> {
  const listed = [
    ...new Set(AI_CHOICE_ABILITIES.flatMap((ability) => policy.automatic[ability] ?? [])),
  ]
  const refused = new Map<Refusal, string[]>()
  const elsewhere = new Set(Object.values(policy.automatic).flat())
  const consents: Record<string, AiAssistDestination> = Object.fromEntries(
    Object.entries(current.onlineConsents).flatMap(([ref, consent]) =>
      consent !== null && elsewhere.has(ref) && !listed.includes(ref) ? [[ref, consent]] : [],
    ),
  )
  for (const id of listed) {
    const profile = await profileOfRef(profiles, id)
    const already = listsOf(current.automatic, id)
    const entry: Entry = {
      profile,
      entering: listsOf(policy.automatic, id).filter((ability) => !already.includes(ability)),
      shown: shown[id],
      before: current.onlineConsents[id] ?? null,
      quotaMissing: profile !== null && (await quotaMissing(profile)),
    }
    const { refusal, consent } = bindOne(entry, salt)
    if (refusal !== null) refused.set(refusal, [...(refused.get(refusal) ?? []), id])
    if (consent !== null) consents[id] = consent
  }
  const first = REFUSALS.find((reason) => refused.has(reason))
  if (first !== undefined) {
    return { ok: false, reason: first, models: refused.get(first) ?? [] }
  }
  return { ok: true, stored: { ...policy, onlineConsents: consents, fingerprintSalt: salt } }
}

export interface StaleConsentDeps {
  readonly policy: AssistPolicyAccess
  readonly profiles: ProfileById
  readonly logger: IScopedLogger
}

/** Whether `profile`, read and present, goes somewhere its stored permission was not given for. */
function goesElsewhere(
  stored: StoredAssistPolicy,
  ref: AiModelRef,
  profile: LlmProfile | null,
  salt: string,
): boolean {
  if ((stored.onlineConsents[ref] ?? null) === null || profile === null) return false
  const now = readDestinationOf(profile, salt)
  return now.known && !onlineAllowedFor(stored, ref, now.destination)
}

/** The policy without some models: out of every list, and without their permission. */
function without(stored: StoredAssistPolicy, refs: ReadonlySet<AiModelRef>): StoredAssistPolicy {
  return {
    ...stored,
    automatic: Object.fromEntries(
      Object.entries(stored.automatic).map(([word, list]) => [
        word,
        list.filter((ref) => !refs.has(ref)),
      ]),
    ),
    onlineConsents: Object.fromEntries(
      Object.entries(stored.onlineConsents).filter(([ref]) => !refs.has(ref)),
    ),
  }
}

/**
 * Withdraws the permissions whose destination no longer matches, takes those profiles out of the
 * Automatic lists, and answers the policy as it now stands. A permission is work an administrator
 * did, so one reading never destroys it (D49): a read that fails throws before this, a profile that
 * reads as absent withdraws nothing, and a profile that reads as going elsewhere must read so TWICE,
 * against the same permission. Until then the permission is only not in force (`onlineAllowedFor`).
 *
 * The second reading and the write are one turn of the policy store (`update`): a save that
 * answered `saved` is either seen here whole or lands after this, never overwritten by it.
 */
export async function withdrawStaleConsents(
  deps: StaleConsentDeps,
  stored: StoredAssistPolicy,
  /** What each reference reads as now. */
  profiles: ReadonlyMap<AiModelRef, LlmProfile | null>,
  salt: string,
): Promise<StoredAssistPolicy> {
  const stale = [...profiles].flatMap(([id, profile]) =>
    goesElsewhere(stored, id, profile, salt) ? [id] : [],
  )
  if (stale.length === 0) return stored
  const confirmed = new Set<string>()
  let withdrawn: StoredAssistPolicy | null
  try {
    withdrawn = await deps.policy.update(async (current) => {
      for (const id of stale) {
        const same =
          current.onlineConsents[id]?.fingerprint === stored.onlineConsents[id]?.fingerprint
        if (same && goesElsewhere(current, id, await profileOfRef(deps.profiles, id), salt)) {
          confirmed.add(id)
        }
      }
      return confirmed.size === 0 ? null : without(current, confirmed)
    })
  } catch (err) {
    // A reading that failed is unknown, and says so to the caller; a write that failed leaves the
    // permission not in force either way, and the next read tries again.
    if (confirmed.size === 0) throw err
    deps.logger.warn('ai-assist online permission could not be withdrawn', {
      meta: { error: err instanceof Error ? err.name : 'unknown' },
    })
    return stored
  }
  if (withdrawn === null) return stored
  deps.logger.info('ai-assist online permission withdrawn: the profile sends text elsewhere now', {
    meta: { models: [...confirmed].join(' ') },
  })
  return withdrawn
}
