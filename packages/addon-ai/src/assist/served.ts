/**
 * What people are served with RIGHT NOW: the policy, the profiles it names, where text would go.
 *
 * One reading shared by the availability read, the administrator's verdict and every run, so the
 * three can never disagree. Nothing is cached: a profile's address may have been edited since the
 * last call, and the reach is a property of the address.
 */
import {
  type AiAbilityWord,
  type AiAssistCandidate,
  type AiAssistDestination,
  AiAssistLanguageSchema,
  type AiAssistLimits,
  type AiAssistPolicy,
  type AiAssistPolicyView,
  type AiAssistProfileVerdict,
  type AiModelRef,
  abilityIsOn,
  type CapCaller,
  type IScopedLogger,
  type LlmProfile,
} from '@dominevo/types'
import { type AppleNodeView, withAppleVision } from '../apple-profile.js'
import { httpConnectionOf, missingHeaderOf } from '../kinds/http-connection.js'
import { appleNodeIdOf } from '../kinds/provider-config.js'
import { NO_OWN, type OwnServed, type ServedLimits } from '../own/own-models-served.js'
import type { OwnAccountName } from '../own/own-calls.js'
import type { AutomaticMember } from './automatic.js'
import { chatDestinationOf, streamsFromHub } from './chat-offer.js'
import {
  fingerprintSaltOf,
  listsOf,
  onlineAllowedFor,
  policyOf,
  revisionOf,
  profileOfRef,
  readDestinationOf,
  type StoredAssistPolicy,
  withdrawStaleConsents,
} from './cloud-consent.js'
import { modelIdOf, modelLabelOf, refOf } from './model-ids.js'
import { isPersonHere } from './may-use.js'
import type { AssistPolicyAccess } from './policy-store.js'
import { reachOfProfile } from './reach.js'

/** What the account behind a profile is like at this moment. */
export interface AccountState {
  readonly usesYourData: boolean
  readonly resting: boolean
  /** `null` = available, or nobody said until when. */
  readonly restingUntil: number | null
  /** For its free quota only, and none is declared for this model: it is not used. */
  readonly quotaMissing: boolean
}

export interface AccountStates {
  /** Throws when it cannot be read: an account nobody could look at is not an available one. */
  of(profile: LlmProfile): Promise<AccountState>
  /** The part an administrator can change; it does not need the account's count. */
  quotaMissing(profile: LlmProfile): Promise<boolean>
}

const PLAIN_ACCOUNT: AccountState = {
  usesYourData: false,
  resting: false,
  restingUntil: null,
  quotaMissing: false,
}

export interface ServedDeps {
  /** Written to withdraw an online permission whose destination no longer matches, and to mint the fingerprint salt. */
  readonly policy: AssistPolicyAccess
  readonly profiles: {
    getById(id: string): Promise<LlmProfile | null>
    list(): Promise<LlmProfile[]>
  }
  readonly logger: IScopedLogger
  readonly appleNodes?: Pick<AppleNodeView, 'get'>
  /** Absent = no account is known to rest or to use what it is sent. */
  readonly accounts?: AccountStates
  /** What a person's own accounts serve THEIR conversations with. Absent = nobody has any. */
  readonly own?: (userId: string, salt: string, limits: ServedLimits) => Promise<OwnServed>
}

/** One model of an Automatic list that can answer people. */
export interface ServedModel extends AutomaticMember {
  /** The opaque name a person picks it by. */
  readonly id: string
  readonly label: string
  readonly profile: LlmProfile
  readonly destination: AiAssistDestination | null
  readonly limits: AiAssistLimits
  readonly contextTokens: number | null
  /** What else the administrator lets it do for people. */
  readonly features: readonly AiAbilityWord[]
  /** The account of a person it runs on; absent = the house's. */
  readonly own?: OwnAccountName
}

/** A model of the chat list whose answer the hub can stream, with the destination it is told by. */
export type ChatModel = ServedModel & { readonly candidate: AiAssistCandidate }

export type BlockedBy = NonNullable<AiAssistProfileVerdict['blockedBy']>

export interface Served {
  readonly policy: AiAssistPolicy
  /** The usable models of the chat list, in the administrator's order. */
  readonly models: readonly ServedModel[]
  /** Why the first of the list is not served; `null` = the list is empty, or someone is served. */
  readonly blockedBy: BlockedBy | null
  /** The caller's own accounts. Empty for everything that is not a conversation of a person's. */
  readonly own: OwnServed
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

/** Where one profile goes now and why it may not serve people, whoever asks. */
function verdictFor(
  stored: StoredAssistPolicy,
  ref: AiModelRef,
  { profile, quotaMissing }: { profile: LlmProfile | null; quotaMissing: boolean },
  salt: string,
): AiAssistProfileVerdict {
  const none = { model: ref, reach: null, destination: null, onlinePermitted: false }
  if (profile === null) return { ...none, blockedBy: 'profile-missing' }
  const reach = reachOfProfile(profile)
  const read = readDestinationOf(profile, salt)
  const destination = read.known ? read.destination : null
  const onlinePermitted = reach === 'hub-cloud' && onlineAllowedFor(stored, ref, destination)
  const lists = listsOf(stored.automatic, ref)
  const blockedBy = (): BlockedBy | null => {
    if (!profile.enabled) return 'profile-disabled'
    if (lists.some((ability) => !abilityIsOn(profile.abilities, ability))) return 'ability-off'
    if (!read.known) return 'secret-unavailable'
    // One that is in no list is not blocked: it was never asked for.
    if (reach === 'hub-cloud' && lists.length > 0 && !onlinePermitted) return 'cloud-not-allowed'
    if (lists.length > 0 && quotaMissing) return 'quota-not-declared'
    return null
  }
  return { model: ref, reach, destination, onlinePermitted, blockedBy: blockedBy() }
}

async function profilesOf(
  deps: ServedDeps,
  refs: readonly AiModelRef[],
): Promise<Map<AiModelRef, LlmProfile | null>> {
  const read = new Map<AiModelRef, LlmProfile | null>()
  for (const ref of refs) {
    const profile = await profileOfRef(deps.profiles, ref)
    read.set(
      ref,
      profile === null ? null : (withAppleVision([profile], deps.appleNodes)[0] ?? null),
    )
  }
  return read
}

/**
 * Throws when the policy, a profile or an account cannot be read, and when the only models left
 * are ones whose secret cannot be: unknown is never "not configured".
 *
 * A permission that is for somewhere else than where a profile goes now is withdrawn here, by
 * whoever reads first: an administrator, an app or a run (`cloud-consent.ts`).
 */
export async function resolveServed(deps: ServedDeps): Promise<Served> {
  const salt = await fingerprintSaltOf(deps.policy)
  const read = await deps.policy.read()
  const profiles = await profilesOf(deps, read.automatic.chat ?? [])
  const stored = await withdrawStaleConsents(deps, read, profiles, salt)
  const models: ServedModel[] = []
  const blocked: BlockedBy[] = []
  for (const ref of stored.automatic.chat ?? []) {
    const profile = profiles.get(ref) ?? null
    const account =
      profile === null ? PLAIN_ACCOUNT : ((await deps.accounts?.of(profile)) ?? PLAIN_ACCOUNT)
    const { quotaMissing } = account
    const verdict = verdictFor(stored, ref, { profile, quotaMissing }, salt)
    if (profile === null || verdict.blockedBy !== null || verdict.reach === null) {
      blocked.push(verdict.blockedBy ?? 'profile-missing')
      continue
    }
    models.push(modelOf(deps, stored, { profile, account, salt, verdict }))
  }
  if (models.length === 0 && blocked.includes('secret-unavailable')) {
    const unread = [...profiles.values()].flatMap((profile) => {
      const missing = profile === null ? null : missingHeaderOf(httpConnectionOf(profile))
      return missing === null ? [] : [missing]
    })
    throw unread[0] ?? new Error('a secret of the models people are served with cannot be read')
  }
  return {
    policy: policyOf(stored),
    models,
    blockedBy: models.length === 0 ? (blocked[0] ?? null) : null,
    own: NO_OWN,
  }
}

/**
 * What the conversations of ONE person are served with: the same, and their own accounts. Whoever
 * did not sign in themselves (a token, a device, an addon) is served with the house's alone.
 */
export async function resolveServedFor(deps: ServedDeps, caller: CapCaller): Promise<Served> {
  const served = await resolveServed(deps)
  if (deps.own === undefined || !isPersonHere(caller)) return served
  const { maxInputChars, maxOutputChars, maxBatch } = served.policy
  const salt = await fingerprintSaltOf(deps.policy)
  const own = await deps.own(caller.userId, salt, { maxInputChars, maxOutputChars, maxBatch })
  return { ...served, own }
}

interface ModelParts {
  readonly profile: LlmProfile
  readonly account: AccountState
  readonly salt: string
  readonly verdict: AiAssistProfileVerdict
}

function modelOf(
  deps: ServedDeps,
  stored: StoredAssistPolicy,
  { profile, account, salt, verdict }: ModelParts,
): ServedModel {
  const facts = modelFacts(profile, deps.appleNodes)
  const reach = verdict.reach ?? 'hub-cloud'
  const told = chatDestinationOf(verdict.destination, reach, salt)
  return {
    ref: verdict.model,
    id: modelIdOf(verdict.model, salt),
    label: modelLabelOf(profile.name, told?.provider ?? 'Model'),
    profile,
    reach,
    destination: verdict.destination,
    candidate:
      told === null
        ? null
        : {
            ...told,
            usesYourData: reach === 'hub-cloud' && account.usesYourData,
            owner: 'house',
            resting: account.resting,
            restingUntil: account.resting ? account.restingUntil : null,
          },
    languages: facts.languages,
    contextTokens: profile.contextLength ?? facts.contextTokens,
    features: stored.features[verdict.model] ?? [],
    limits: {
      contextTokens: facts.contextTokens,
      maxInputChars: stored.maxInputChars,
      maxOutputChars: stored.maxOutputChars,
      maxBatch: stored.maxBatch,
    },
  }
}

/** What Automatic answers a conversation with, in order: the person's own first, if they want that. */
export function automaticModelsOf({ models, own }: Pick<Served, 'models' | 'own'>): ChatModel[] {
  return chatModelsOf([...(own.first ? own.models : []), ...models])
}

/** Every model the person may pick: their own ones also when Automatic does not use them. */
export function offeredModelsOf({ models, own }: Pick<Served, 'models' | 'own'>): ChatModel[] {
  return chatModelsOf([...own.models, ...models])
}

/** The models a conversation may run on: the hub names where they go, and holds their stream. */
export function chatModelsOf(models: readonly ServedModel[]): ChatModel[] {
  return models.flatMap((model) =>
    model.candidate !== null && streamsFromHub(model.profile)
      ? [{ ...model, candidate: model.candidate }]
      : [],
  )
}

/**
 * What an administrator reads: the policy, and for every profile of the hub where it goes and why
 * it does not serve people. Unlike a run, it answers while a secret cannot be read, with the state
 * named: that profile shows no destination (so it cannot be allowed), and its stored permission is
 * neither compared nor withdrawn.
 */
export async function resolvePolicyView(deps: ServedDeps): Promise<AiAssistPolicyView> {
  const salt = await fingerprintSaltOf(deps.policy)
  const read = await deps.policy.read()
  const all = withAppleVision(await deps.profiles.list(), deps.appleNodes)
  const profiles = new Map<AiModelRef, LlmProfile | null>(
    all.map((profile) => [refOf(profile.id), profile]),
  )
  const stored = await withdrawStaleConsents(deps, read, profiles, salt)
  const listed = Object.values(stored.automatic).flat()
  const verdicts = await Promise.all(
    [...new Set([...listed, ...profiles.keys()])].map(async (ref) => {
      const profile = profiles.get(ref) ?? null
      const quotaMissing =
        profile !== null && ((await deps.accounts?.quotaMissing(profile)) ?? false)
      return verdictFor(stored, ref, { profile, quotaMissing }, salt)
    }),
  )
  const usable = new Set(verdicts.flatMap((v) => (v.blockedBy === null ? [v.model] : [])))
  return {
    policy: policyOf(stored),
    revision: revisionOf(stored),
    verdict: {
      profiles: verdicts,
      servedToPeople: (stored.automatic.chat ?? []).some((ref) => usable.has(ref)),
    },
  }
}
