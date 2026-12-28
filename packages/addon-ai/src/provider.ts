/**
 * `llm` provider core — a plain object closure over its deps (the
 * `createNotificationOutputProvider` shape). Dispatch resolves a profile,
 * routes to the right adapter (or a node's runtime via nodePin), and writes ONE
 * usage row per profile actually called (ok or error) — one per call, except a
 * guardrail fallback, where the refused attempt keeps its own row. Secrets are
 * redacted on read and merged on write; a stored key never round-trips.
 */

import { tableSaysPictures } from './abilities/pictures-table.js'
import { randomUUID } from 'node:crypto'
import type {
  AppleFmAvailability,
  ILlmProvider,
  IScopedLogger,
  LlmGenerateBaseInput,
  LlmGenerateResult,
  LlmImage,
  LlmListModelsResult,
  LlmNodeModel,
  LlmProfile,
  LlmProvider,
  LlmProviderConfig,
  LlmRuntimeAppleCompleteInput,
  LlmRuntimeCompleteInput,
  LlmRuntimeDiskUsage,
  LlmRuntimeNode,
  LlmRuntimeStatus,
  LlmSaveProviderInput,
  ManagedModelCatalogEntry,
  ManagedModelRef,
  ManagedRuntimeConfig,
} from '@dominevo/types'
import { type AiAbilityState, mayBeSwitchedOn } from '@dominevo/types'
import { abilitiesForSave, type PicturesFact } from './abilities/derive.js'
import { ABILITY_TEST_CONSUMER, AbilityTests } from './abilities/run-ability-test.js'
import {
  type AppleNodeView,
  isIdentityConsumer,
  stampAppleProfile,
  withAppleVision,
} from './apple-profile.js'
import { hasAccountOnline, isOnlineProvider } from './assist/reach.js'
import { modelInfoOfSpec, providerCatalog, withModelDefaults } from './catalog/provider-catalog.js'
import { type ProviderTypeSpec, providerTypeOf } from './catalog/provider-types.js'
import { listHttpModels } from './client/list-models.js'
import type { LlmClient, LlmFunction, LlmFunctionStep, LlmTurn } from './client/llm-client.js'
import { resolveRetryPolicy } from './client/retry-policy.js'
import { composeProfile } from './compose-profile.js'
import type { DefaultGuard } from './default-watch.js'
import { DefaultsStore } from './defaults-store.js'
import { mergeHeaders, redactHeaders } from './header-secrets.js'
import { descriptorOf } from './kinds/descriptors.js'
import {
  httpConnectionFrom,
  httpConnectionOf,
  isHttpKind,
  missingHeaderOf,
} from './kinds/http-connection.js'
import {
  appleNodeIdOf,
  managedRuntimeOf,
  secretFieldOf,
  validateProviderConfig,
  validateProviderRecordConfig,
} from './kinds/provider-config.js'
import { type ProfileDraft, ProfileStore } from './profile-store.js'
import type { ProviderAccount, ProviderAccounts } from './provider-accounts.js'
import type { AccountTerms, ProviderRecord } from './provider-store.js'
import { type LlmPurpose, nextFallbackProfile, resolveProfile } from './resolve-profile.js'
import { CancelRegistry } from './runtime/cancel-registry.js'
import { resolveHfReference } from './runtime/hf-ref.js'
import {
  keepsStoredSecret,
  markSecretSet,
  mergeProfileSecrets,
  profileSecretOf,
  REDACTED_MARKER,
  redactKey,
  type SecretHolder,
} from './secrets.js'
import type { OpenStreamOpts, OpenStreamOutcome } from './stream/model-stream.js'
import { allowAllBudgetGate, type BudgetGate, type UsageRecorder } from './usage/usage-port.js'

export const AI_ADDON_ID = 'ai'

/** Node-side runtime seam — implemented over nodePin in Task 17. */
export interface RuntimeClient {
  complete(nodeId: string, input: LlmRuntimeCompleteInput): Promise<LlmGenerateResult>
  completeApple(nodeId: string, input: LlmRuntimeAppleCompleteInput): Promise<LlmGenerateResult>
  /** Idempotent on the node; forwarded by `llm.cancel` for node-side generations. */
  cancel(nodeId: string, requestId: string): Promise<void>
  appleAvailability(nodeId: string): Promise<AppleFmAvailability>
  ensureStarted(nodeId: string, runtime: ManagedRuntimeConfig): Promise<LlmRuntimeStatus>
  stopRuntime(nodeId: string): Promise<void>
  status(nodeId: string): Promise<LlmRuntimeStatus>
  installModel(nodeId: string, model: ManagedModelRef): Promise<void>
  deleteModel(nodeId: string, file: string): Promise<void>
  listLocalModels(nodeId: string): Promise<LlmNodeModel[]>
  getDiskUsage(nodeId: string): Promise<LlmRuntimeDiskUsage>
  listRuntimeNodeIds(): Promise<string[]>
  /** From the capability REGISTRY (a local read) — not the topology walk. */
  listRegisteredRuntimeNodeIds(): Promise<string[] | null>
}

export interface LlmProviderDeps {
  readonly store: ProfileStore
  readonly defaults: DefaultsStore
  /** Says which defaults do not work, and tells administrators once. */
  readonly watch: DefaultGuard
  /** The transport. There is no second one — every kind goes through it. */
  readonly client: LlmClient
  /** What was declared of each provider account and what it used. `client` is already metered. */
  readonly accounts: Pick<ProviderAccounts, 'shown' | 'forget'>
  readonly usage: UsageRecorder
  readonly budget?: BudgetGate
  readonly runtime?: RuntimeClient
  readonly catalog?: readonly ManagedModelCatalogEntry[]
  readonly addonId?: string
  readonly logger?: IScopedLogger
  /** Egress-restricted-node relay: hub tars a locally-resident model and pushes
   *  it to the target node via the reused model-distributor cap (spec §4.2).
   *  Used as a fallback when a direct per-node install fails. */
  readonly distributeModel?: (nodeId: string, model: ManagedModelRef) => Promise<void>
  /** The hub's mirror of each node's Apple availability. Absent = all unknown. */
  readonly appleNodes?: AppleNodeView
  /** Injected so a test can answer `listModels` without a network. */
  readonly listModelsFetch?: typeof fetch
}

/** A model list is a GET; a vendor that takes longer than this is down. */
const LIST_MODELS_TIMEOUT_MS = 15_000

/**
 * The profile's sampling defaults under the caller's per-call values. The HTTP
 * client applies these itself from the profile it is handed; a generation that
 * runs on a node receives only this input, so the hub resolves them here.
 */
function withProfileDefaults(
  input: LlmGenerateBaseInput,
  profile: LlmProfile,
): LlmGenerateBaseInput {
  const system = input.system ?? profile.systemPrompt
  const temperature = input.temperature ?? profile.temperature
  const topP = input.topP ?? profile.topP
  const topK = input.topK ?? profile.topK
  const maxTokens = input.maxTokens ?? profile.maxTokens
  const reasoningEffort = input.reasoningEffort ?? profile.reasoningEffort
  return {
    ...input,
    ...(system !== undefined ? { system } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
    ...(topP !== undefined ? { topP } : {}),
    ...(topK !== undefined ? { topK } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
  }
}

/** Such a model has no stream: it is asked through the runtime of its node. */
function runsOnNode({ kind }: LlmProfile): boolean {
  return kind === 'managed-local' || kind === 'apple-foundation'
}

function requireRuntime(runtime: RuntimeClient | undefined): RuntimeClient {
  if (runtime === undefined) throw new Error('llm-runtime client not wired')
  return runtime
}

/**
 * The connection `listModels` dials: the draft (or the stored bag), with every
 * untouched secret (absent or the redaction marker) resolved from the STORED
 * provider of the same type. The values go to the vendor, never back to the
 * caller. A stored secret the keychain cannot serve is `auth`, a header that
 * has no value anywhere `invalid`: nothing is dialed without it.
 */
function connectionForListing(
  kind: string,
  draft: LlmProviderConfig,
  stored: ProviderRecord | null,
): ListingConnection {
  const merged = mergeHeaders(stored?.providerConfig ?? null, draft)
  if (!merged.ok) return { ok: false, code: 'invalid', message: merged.message }
  const locked: ListingConnection = { ok: false, code: 'auth', message: SECRET_LOCKED_MESSAGE }
  if (missingHeaderOf(httpConnectionFrom(merged.config)) !== null) return locked
  const field = secretFieldOf(kind)
  if (field === null) return merged
  const incoming = merged.config[field]
  if (incoming !== undefined && incoming !== REDACTED_MARKER) return merged
  const { [field]: _untouched, ...rest } = merged.config
  if (stored === null || !stored.hasKey) return { ok: true, config: rest }
  if (stored.lock !== undefined) return locked
  const secret = profileSecretOf(stored)
  return { ok: true, config: secret !== undefined ? { ...rest, [field]: secret } : rest }
}

type ListingConnection =
  | { readonly ok: true; readonly config: LlmProviderConfig }
  | { readonly ok: false; readonly code: 'auth' | 'invalid'; readonly message: string }

/** What leaves this process of a provider or a composed profile: which secrets are set, no value. */
function redactForWire<T extends SecretHolder>(holder: T, hasKey: boolean): T {
  const safe = hasKey ? markSecretSet(holder) : redactKey(holder)
  return { ...safe, providerConfig: redactHeaders(safe.providerConfig) }
}

/** A provider as the cap serves it: no secret travels, `hasKey` and the markers say what is set. */
function providerForWire(
  record: ProviderRecord,
  addonId: string,
  account: ProviderAccount,
): LlmProvider {
  return {
    id: record.id,
    addonId,
    providerType: record.providerType,
    name: record.name,
    providerConfig: redactForWire(record, record.hasKey).providerConfig,
    hasKey: record.hasKey,
    ...(record.lock !== undefined ? { keyLocked: record.lock } : {}),
    ...account,
  }
}

/**
 * What is stored of the account after a save. A provider at home has no such terms, unless a model
 * of it is forwarded online: they are refused when sent. What was said while one was stays stored
 * while none is, hidden and without effect, for the next one: a save then cannot change it. Dropped
 * when the address moves from a service online into the house, or out of it: what is on the other
 * side is another account (`anotherAccount`), and only what this save says is of it.
 */
function termsForSave(
  input: LlmSaveProviderInput,
  stored: AccountTerms | null,
  { online, anotherAccount }: { readonly online: boolean; readonly anotherAccount: boolean },
): AccountTerms {
  const kept = anotherAccount ? null : stored
  if (!online) {
    if (input.usesYourData === true) {
      throw new Error(`provider "${input.name}" is at home: nothing it is sent leaves the house`)
    }
    if (input.quota !== undefined && input.quota !== null) {
      throw new Error(`provider "${input.name}" is at home: it has no quota to keep to`)
    }
    return kept ?? { usesYourData: null, quota: null }
  }
  return {
    usesYourData: input.usesYourData ?? kept?.usesYourData ?? null,
    quota: input.quota === undefined ? (kept?.quota ?? null) : input.quota,
  }
}

/** What makes a provider the account it is, without what is only set on it. */
function accountKeyOf(kind: string, config: LlmProviderConfig): string {
  const { baseUrl, extraHeaders } = httpConnectionFrom(config)
  const headers = (extraHeaders ?? []).map(({ name, value }) => [name, value ?? null])
  return JSON.stringify([baseUrl ?? null, config[secretFieldOf(kind) ?? ''] ?? null, headers])
}

const SECRET_LOCKED_MESSAGE =
  'a stored secret of this provider is in the keychain and cannot be read right now; unlock it on System -> Secrets'

/** What `fetchModels` asks: a saved provider, or a draft of a type. */
interface FetchModelsInput {
  readonly providerId?: string | undefined
  readonly providerType?: string | undefined
  readonly connection?: LlmProviderConfig | undefined
}

/** The live answer, with the provider type it was asked of (`null` = the question was invalid). */
interface FetchedModels {
  readonly result: LlmListModelsResult
  readonly spec: ProviderTypeSpec | null
}

/**
 * The profile writes and the probe that are NOT capability methods any more: the `ai` instances
 * provider (`integration-instances`) is their only caller, so the cap carries none of them.
 */
export interface ProfileOps {
  /** Validate and persist one profile (the provider owns `providerConfig`); answers it redacted. */
  readonly save: (draft: ProfileDraft) => Promise<LlmProfile>
  /** One tiny REAL generation against a stored profile. */
  readonly test: (profileId: string) => Promise<LlmGenerateResult>
}

/** One model call made for a PERSON (the `ai-assist` capability): everything it may carry. */
export interface PeopleRunRequest {
  /** The profile the administrator chose for people. Never resolved here, never replaced. */
  readonly profile: LlmProfile
  /** The hub's own frame. It replaces the profile's system prompt. */
  readonly system: string
  readonly prompt: string
  readonly jsonSchema?: Record<string, unknown>
  readonly maxTokens?: number
  /** Minted by the hub for this call; a person's own id never names an engine call. */
  readonly requestId: string
}

/** One conversation of a PERSON, answered as a stream. The same rules as {@link PeopleRunRequest}. */
export interface PeopleStreamRequest {
  readonly profile: LlmProfile
  readonly system: string
  /** The turns before `prompt`, each sent as a message of its own. */
  readonly history: readonly LlmTurn[]
  readonly prompt: string
  /** The pictures of `prompt`. */
  readonly images?: readonly LlmImage[]
  readonly maxTokens: number
  /** What the model may ask for; the caller runs it and asks again (`LlmCallRequest`). */
  readonly functions?: readonly LlmFunction[]
  readonly steps?: readonly LlmFunctionStep[]
  readonly answerNow?: boolean
  /** Over the profile's own. */
  readonly temperature?: number
}

/**
 * The path a person's text takes to a model. Apart from `generate` on purpose: one profile and
 * one attempt (no default chain, no guardrail fallback to another profile, no retry), no HTTP
 * redirect followed, and no usage row or log line of its own: the caller accounts for the run,
 * and nothing here sees more than ids. The engine's generate path has no tool calling at all;
 * a conversation may carry functions, which its runner chooses, runs and bounds (`home-functions.ts`).
 */
export interface PeopleOps {
  readonly run: (request: PeopleRunRequest) => Promise<LlmGenerateResult>
  readonly cancel: (requestId: string) => Promise<void>
  /** Stopped by `opts.signal`. `unsupported`: the model runs on a node, which has no stream. */
  readonly stream: (
    request: PeopleStreamRequest,
    opts: OpenStreamOpts,
  ) => Promise<OpenStreamOutcome>
}

export const AI_ASSIST_CONSUMER = 'ai-assist'

export interface LlmProviderParts {
  readonly provider: ILlmProvider
  readonly profiles: ProfileOps
  readonly people: PeopleOps
}

/** The capability provider alone, for a caller that never saves or probes a profile. */
export function createLlmProvider(deps: LlmProviderDeps): ILlmProvider {
  return buildLlmProvider(deps).provider
}

export function buildLlmProvider(deps: LlmProviderDeps): LlmProviderParts {
  const addonId = deps.addonId ?? AI_ADDON_ID
  const budget = deps.budget ?? allowAllBudgetGate

  /**
   * Generations a caller can still stop.
   *
   * An `AbortSignal` dies at the process boundary, so the id is what crosses it
   * and this map is where it lands. Entries are removed in a `finally`, which
   * matters more than it looks: a leak here is a controller per notification,
   * forever, on the hub's longest-lived addon.
   */
  const inFlight = new Map<string, AbortController>()
  /**
   * Generations running on ANOTHER node, by `requestId` → the node they were
   * pinned to. An `AbortController` here would abort nothing: the work is
   * behind a nodePin, so `cancel` forwards `llmRuntime.cancel` to that node.
   */
  const remoteInFlight = new Map<string, string>()
  /**
   * A cancel for an id nothing has registered YET — it arrived while the call
   * was still in the budget check or reading the profile store. Kept as a
   * short-lived tombstone so the call is stopped the moment it would start.
   */
  const earlyCancels = new CancelRegistry()
  /** What each saved provider's own server last said about its models: whether they see pictures. */
  const reported = new Map<string, boolean>()
  const reportedKey = (providerId: string, model: string): string => `${providerId}:${model}`

  async function onNode(
    requestId: string | undefined,
    nodeId: string,
    run: () => Promise<LlmGenerateResult>,
  ): Promise<LlmGenerateResult> {
    if (requestId === undefined) return run()
    remoteInFlight.set(requestId, nodeId)
    try {
      return await run()
    } finally {
      if (remoteInFlight.get(requestId) === nodeId) remoteInFlight.delete(requestId)
    }
  }

  async function resolveById(profileId: string): Promise<LlmProfile | null> {
    return deps.store.getById(profileId)
  }

  /** Why a stored key or header value of `profile` cannot be used now; `null` = nothing is missing. */
  const secretLockOf = (profile: LlmProfile): string | null =>
    deps.store.lockedReason(profile.id) ??
    missingHeaderOf(httpConnectionOf(profile))?.message ??
    null

  /** One profile, one attempt. Never writes usage — `dispatch` owns that. */
  async function runOn(
    profile: LlmProfile,
    input: LlmGenerateBaseInput,
    images: readonly LlmImage[] | undefined,
    noRedirect = false,
  ): Promise<LlmGenerateResult> {
    if (input.requestId !== undefined && earlyCancels.takeTombstone(input.requestId)) {
      return { ok: false, code: 'timeout', message: 'the call was cancelled' }
    }
    if (profile.kind === 'managed-local') {
      const runtime = deps.runtime
      const managed = managedRuntimeOf(profile)
      if (runtime === undefined || managed === null) {
        return { ok: false, code: 'unavailable', message: 'managed runtime not configured' }
      }
      return onNode(input.requestId, managed.nodeId, () =>
        runtime.complete(managed.nodeId, {
          ...input,
          ...(images !== undefined ? { images: [...images] } : {}),
          runtime: managed,
          timeoutMs: profile.timeoutMs,
        }),
      )
    }

    if (profile.kind === 'apple-foundation') {
      if (isIdentityConsumer(input.consumer)) {
        deps.logger?.warn('llm identity consumer refused on Apple Foundation Models', {
          meta: { consumer: input.consumer, profileId: profile.id },
        })
        return {
          ok: false,
          code: 'bad-request',
          message: 'Apple Foundation Models is never used for identity or biometric work',
        }
      }
      const runtime = deps.runtime
      const nodeId = appleNodeIdOf(profile)
      if (runtime === undefined || nodeId === null) {
        return { ok: false, code: 'unavailable', message: 'apple-foundation profile has no node' }
      }
      if (deps.appleNodes?.isKnownOffline(nodeId) === true) {
        // Never dial a node the registry already calls offline: a nodePin
        // there waits out discovery (30 s) before it fails.
        deps.logger?.info('llm apple-foundation node is offline; not dispatched', {
          meta: { consumer: input.consumer, profileId: profile.id, nodeId },
        })
        return { ok: false, code: 'unavailable', message: `node "${nodeId}" is offline` }
      }
      return onNode(input.requestId, nodeId, () =>
        runtime.completeApple(nodeId, {
          ...withProfileDefaults(input, profile),
          ...(images !== undefined ? { images: [...images] } : {}),
          timeoutMs: input.timeoutMs ?? profile.timeoutMs,
        }),
      )
    }

    const lock = secretLockOf(profile)
    if (lock !== null) {
      // A key or a header value is stored in the keychain and the keychain
      // cannot serve it: say so, never send the call out without it.
      deps.logger?.warn('llm profile secret unavailable; call not dispatched', {
        meta: { profileId: profile.id, consumer: input.consumer, reason: lock },
      })
      return {
        ok: false,
        code: 'unavailable',
        message: `a secret of profile "${profile.id}" is in the keychain and cannot be read (${lock}); unlock it on System -> Secrets`,
      }
    }

    const timeoutMs = input.timeoutMs ?? profile.timeoutMs
    // A call with no `requestId` is simply not cancellable — the bound is still
    // the backstop. Callers that gate on a deadline SHOULD send one.
    const controller = new AbortController()
    const requestId = input.requestId
    if (requestId !== undefined) inFlight.set(requestId, controller)
    try {
      return await deps.client.generate(
        {
          profile,
          ...(input.system !== undefined ? { system: input.system } : {}),
          prompt: input.prompt,
          ...(images !== undefined ? { images } : {}),
          ...(input.jsonSchema !== undefined ? { jsonSchema: input.jsonSchema } : {}),
          ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
          ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
          ...(input.topP !== undefined ? { topP: input.topP } : {}),
          ...(input.topK !== undefined ? { topK: input.topK } : {}),
          ...(input.reasoningEffort !== undefined
            ? { reasoningEffort: input.reasoningEffort }
            : {}),
          retry: resolveRetryPolicy(input.consumer, profile.retry, input.retry),
          ...(noRedirect ? { noRedirect: true } : {}),
          signal: controller.signal,
        },
        timeoutMs,
      )
    } finally {
      if (requestId !== undefined) inFlight.delete(requestId)
    }
  }

  const abilityTests = new AbilityTests({
    store: deps.store,
    lockOf: secretLockOf,
    openStream: async (request, opts) =>
      runsOnNode(request.profile) ? { kind: 'unsupported' } : deps.client.openStream(request, opts),
    generate: (profile, { images, ...question }) =>
      runOn(
        profile,
        {
          ...question,
          consumer: ABILITY_TEST_CONSUMER,
          retry: { enabled: false, maxAttempts: 1 },
        },
        images,
        true,
      ),
    usage: deps.usage,
    now: () => Date.now(),
  })

  /**
   * Resolve, run, and write ONE usage row per profile actually called.
   *
   * A GUARDRAIL refusal is the backend declining the request, not an answer to
   * it — Apple refuses surveillance-framed prompts in 0.1 s — so the caller's
   * next profile in the chain gets the request (`nextFallbackProfile`). The
   * refused attempt keeps its own row: it was a real call on that profile, and
   * its error rate is how the operator sees how often that happens.
   */
  async function dispatch(
    input: LlmGenerateBaseInput,
    images: readonly LlmImage[] | undefined,
  ): Promise<LlmGenerateResult> {
    const purpose: LlmPurpose = images !== undefined && images.length > 0 ? 'vision' : 'text'

    const record = async (
      result: LlmGenerateResult,
      profile: LlmProfile | undefined,
      startedAt: number,
    ): Promise<LlmGenerateResult> => {
      await deps.usage.record({
        ts: startedAt,
        consumer: input.consumer,
        ...(profile !== undefined
          ? { profileId: profile.id, kind: profile.kind, model: profile.model }
          : {}),
        inputTokens: result.ok ? result.usage.inputTokens : 0,
        outputTokens: result.ok ? result.usage.outputTokens : 0,
        latencyMs: result.ok ? result.latencyMs : Date.now() - startedAt,
        ok: result.ok,
        ...(result.ok ? {} : { errorCode: result.code }),
        imageCount: images?.length ?? 0,
      })
      return result
    }

    const startedAt = Date.now()
    const budgetErr = await budget.check(input.consumer)
    if (budgetErr !== null) return record(budgetErr, undefined, startedAt)

    const stored = await deps.store.list()
    // Only a question with a picture reads what a node reports of its model.
    const profiles = purpose === 'vision' ? withAppleVision(stored, deps.appleNodes) : stored
    const defaults = await deps.defaults.list()
    const selector = { profileId: input.profileId, consumer: input.consumer, purpose }
    const resolved = resolveProfile(profiles, defaults, selector)
    if (!resolved.ok) {
      if (input.profileId === undefined) deps.watch.unanswered(input.consumer, purpose)
      return record(resolved.err, undefined, startedAt)
    }

    const tried = new Set<string>()
    let profile = resolved.profile
    for (;;) {
      tried.add(profile.id)
      const attemptStartedAt = Date.now()
      const result = await record(await runOn(profile, input, images), profile, attemptStartedAt)
      if (result.ok || result.refusalSource !== 'guardrail') return result
      if (input.profileId !== undefined) {
        // A caller that NAMED a profile pinned it — for privacy (on-device
        // only) or because it is testing that profile. Re-sending its prompt to
        // a default it did not choose, possibly a cloud one, is not ours to do.
        deps.logger?.warn('llm guardrail refusal on an explicitly chosen profile; no fallback', {
          meta: { consumer: input.consumer, profileId: profile.id, requestId: input.requestId },
        })
        return result
      }
      const next = nextFallbackProfile(profiles, defaults, selector, tried)
      if (next === null) {
        deps.logger?.warn('llm guardrail refusal; no fallback profile left', {
          meta: { consumer: input.consumer, profileId: profile.id, requestId: input.requestId },
        })
        return result
      }
      deps.logger?.info('llm guardrail refusal; falling back to the next profile', {
        meta: {
          consumer: input.consumer,
          profileId: profile.id,
          fallbackProfileId: next.id,
          requestId: input.requestId,
        },
      })
      profile = next
    }
  }

  async function resolveManagedProfile(profileId: string): Promise<{
    profile: LlmProfile
    runtime: ManagedRuntimeConfig
  }> {
    const profile = await resolveById(profileId)
    if (profile === null) throw new Error(`profile "${profileId}" not found`)
    const runtime = managedRuntimeOf(profile)
    if (runtime === null) {
      throw new Error(`profile "${profileId}" is not a managed-local profile`)
    }
    return { profile, runtime }
  }

  /** `managed-local`: the curated catalogue, plus the GGUFs already on the node. */
  async function listManagedModels(config: LlmProviderConfig): Promise<LlmListModelsResult> {
    const catalog = (deps.catalog ?? []).map((entry) => ({
      id: entry.id,
      label: entry.label,
      contextLength: entry.contextSizeDefault,
      features: { vision: entry.purpose === 'vision' },
    }))
    const nodeId = typeof config.nodeId === 'string' && config.nodeId !== '' ? config.nodeId : null
    if (nodeId === null || deps.runtime === undefined) return { ok: true, models: catalog }
    try {
      const onNode = await deps.runtime.listLocalModels(nodeId)
      // Only files the catalogue does not already account for.
      const files = onNode
        .filter((m) => m.catalogId === undefined)
        .map((m) => ({ id: m.file, label: m.file }))
      return { ok: true, models: [...catalog, ...files] }
    } catch (err: unknown) {
      return {
        ok: false,
        code: 'network',
        message: `node "${nodeId}" did not list its models: ${err instanceof Error ? err.message : String(err)}`,
      }
    }
  }

  /** Whether a model sees pictures, by its server's last answer, else by the built-in tables. */
  function picturesFactOf(provider: ProviderRecord, model: string): PicturesFact | null {
    const said = reported.get(reportedKey(provider.id, model))
    if (said !== undefined) return { origin: 'server', sees: said }
    const sees = tableSaysPictures(provider.providerType, model, deps.catalog ?? [])
    return sees === null ? null : { origin: 'table', sees }
  }

  /** The table says the model does not see pictures, and its server did not say otherwise. */
  async function tableSaysTextOnly({ providerId, model }: LlmProfile): Promise<boolean> {
    const provider =
      providerId === undefined ? null : await deps.store.providers.getById(providerId)
    const fact = provider === null ? null : picturesFactOf(provider, model)
    return fact !== null && fact.origin === 'table' && !fact.sees
  }

  const profileOps: ProfileOps = {
    save: async (draft) => {
      const provider = await deps.store.providers.getById(draft.providerId)
      if (provider === null) throw new Error(`provider "${draft.providerId}" not found`)
      const composed = composeProfile(draft.id, { ...draft, addonId }, provider)
      if (composed === null) throw new Error(`profile "${draft.name}" is not valid`)
      // The provider owns `providerConfig`: refuse what its kind does not accept.
      const checked = validateProviderConfig(composed.kind, composed.providerConfig)
      if (!checked.ok) throw new Error(`profile "${draft.name}": ${checked.message}`)
      const before = await deps.store.getById(draft.id)
      const pictures = picturesFactOf(provider, composed.model)
      const validated = {
        ...composed,
        providerConfig: checked.config,
        abilities: abilitiesForSave({
          before,
          model: composed.model,
          providerId: draft.providerId,
          pictures,
          // The model a node carries itself is known by that node.
          answers: composed.kind === 'apple-foundation' ? 'server' : (pictures?.origin ?? null),
        }),
      }
      const stamped =
        validated.kind === 'apple-foundation'
          ? stampAppleProfile(validated, deps.appleNodes)
          : validated
      await deps.store.upsert({
        ...draft,
        addonId,
        model: stamped.model,
        abilities: stamped.abilities,
      })
      return redactForWire(stamped, provider.hasKey)
    },

    test: async (profileId) => {
      const profile = await resolveById(profileId)
      if (profile === null || !profile.enabled) {
        return {
          ok: false,
          code: 'no-profile',
          message: `profile "${profileId}" not found or disabled`,
        }
      }
      return dispatch(
        {
          consumer: 'profile-test',
          profileId,
          prompt: 'Reply with the single word: ok',
          maxTokens: 8,
        },
        undefined,
      )
    },
  }

  /**
   * The models the endpoint of a saved provider or of a draft answers right now. Never throws;
   * never echoes the key. Every model carries the defaults a profile on it starts from.
   */
  async function fetchModels(input: FetchModelsInput): Promise<FetchedModels> {
    const stored =
      input.providerId !== undefined ? await deps.store.providers.getById(input.providerId) : null
    if (input.providerId !== undefined && stored === null && input.connection === undefined) {
      return {
        spec: null,
        result: { ok: false, code: 'invalid', message: `provider "${input.providerId}" not found` },
      }
    }
    const type = input.providerType ?? stored?.providerType
    const spec = type === undefined ? null : providerTypeOf(type)
    if (spec === null) {
      return {
        spec: null,
        result: {
          ok: false,
          code: 'invalid',
          message: `this provider serves no type "${type ?? ''}"`,
        },
      }
    }
    const kind = spec.kind
    const descriptor = descriptorOf(kind)
    if (descriptor === null) {
      return {
        spec,
        result: { ok: false, code: 'invalid', message: `this provider serves no kind "${kind}"` },
      }
    }
    if (descriptor.modelCatalog === 'static') {
      return { spec, result: { ok: true, models: [...(descriptor.staticModels ?? [])] } }
    }
    if (descriptor.modelCatalog === 'none') {
      return {
        spec,
        result: {
          ok: false,
          code: 'unsupported',
          message: `type "${spec.type}" has no model list`,
        },
      }
    }
    // A stored provider of ANOTHER type lends nothing - least of all its key.
    const sameType = stored !== null && stored.providerType === spec.type ? stored : null
    const connection = connectionForListing(
      kind,
      input.connection ?? sameType?.providerConfig ?? {},
      sameType,
    )
    if (!connection.ok) return { spec, result: connection }
    const { config } = connection
    const listed: LlmListModelsResult = isHttpKind(kind)
      ? await listHttpModels(kind, httpConnectionFrom(config), {
          timeoutMs: LIST_MODELS_TIMEOUT_MS,
          ...(deps.listModelsFetch !== undefined ? { fetchImpl: deps.listModelsFetch } : {}),
        })
      : kind === 'managed-local'
        ? await listManagedModels(config)
        : { ok: false, code: 'unsupported', message: `type "${spec.type}" has no model list` }
    if (!listed.ok) return { spec, result: listed }
    if (sameType !== null && isHttpKind(kind)) {
      for (const { id, features } of listed.models) {
        if (features?.vision !== undefined) {
          reported.set(reportedKey(sameType.id, id), features.vision)
        }
      }
    }
    return {
      spec,
      result: {
        ok: true,
        models: listed.models.map((m) => withModelDefaults(spec, m)),
        source: 'live',
      },
    }
  }

  const provider: ILlmProvider = {
    generate: (input) => dispatch(input, undefined),
    generateVision: ({ images, ...input }) => dispatch(input, images),

    /**
     * A saved provider or an unsaved draft (`providerType` + `connection`). The answer is models
     * or a typed failure - never the key. Every model carries the defaults a profile on it
     * starts from; when the endpoint cannot be reached (`network`, `unsupported`) the type's own
     * fallback list answers, marked `source: 'catalog'`. A refused key is never papered over.
     */
    listModels: async ({ providerId, providerType, connection }): Promise<LlmListModelsResult> => {
      const { result, spec } = await fetchModels({ providerId, providerType, connection })
      if (result.ok || spec === null || spec.models.length === 0) return result
      if (result.code !== 'network' && result.code !== 'unsupported') return result
      return {
        ok: true,
        models: spec.models.map((m) => modelInfoOfSpec(m)),
        source: 'catalog',
      }
    },

    listProviderCatalog: async () => providerCatalog(),

    listProviders: async () =>
      Promise.all(
        (await deps.store.providers.list()).map(async (p) =>
          providerForWire(p, addonId, await deps.accounts.shown(p)),
        ),
      ),

    saveProvider: async (input) => {
      const spec = providerTypeOf(input.providerType)
      if (spec === null) throw new Error(`this provider serves no type "${input.providerType}"`)
      const id = input.id ?? `prov-${randomUUID().slice(0, 8)}`
      const existing = input.id !== undefined ? await deps.store.providers.getById(id) : null
      if (existing !== null && existing.providerType !== input.providerType) {
        throw new Error(`provider "${id}" is a ${existing.providerType}; its type cannot change`)
      }
      const holder = { kind: spec.kind, providerConfig: input.providerConfig }
      // A key that is stored but cannot be read must survive a save that does not carry a new one.
      const keepStoredKey =
        existing !== null && keepsStoredSecret(holder) && existing.lock !== undefined
      const headers = mergeHeaders(existing?.providerConfig ?? null, holder.providerConfig)
      if (!headers.ok) throw new Error(`provider "${input.name}": ${headers.message}`)
      const merged = mergeProfileSecrets(existing, { ...holder, providerConfig: headers.config })
      const checked = validateProviderRecordConfig(input.providerType, merged.providerConfig)
      if (!checked.ok) throw new Error(`provider "${input.name}": ${checked.message}`)
      const next = { providerType: input.providerType, providerConfig: checked.config }
      const online = hasAccountOnline(next, await deps.store.modelsOf(id))
      const anotherAccount =
        existing !== null && isOnlineProvider(existing) !== isOnlineProvider(next)
      const terms = termsForSave(input, existing?.terms ?? null, { online, anotherAccount })
      await deps.store.providers.upsert(
        {
          id,
          providerType: input.providerType,
          name: input.name,
          providerConfig: checked.config,
          terms,
        },
        { keepStoredKey },
      )
      // Another key or address is another account: the count of the one before says nothing of it.
      if (
        existing !== null &&
        accountKeyOf(spec.kind, existing.providerConfig) !== accountKeyOf(spec.kind, checked.config)
      ) {
        await deps.accounts.forget(id)
      }
      const saved = await deps.store.providers.getById(id)
      if (saved === null) throw new Error(`provider "${id}" vanished after it was saved`)
      return providerForWire(saved, addonId, await deps.accounts.shown(saved))
    },

    deleteProvider: async ({ id }) => {
      const users = await deps.store.profileIdsOf(id)
      if (users.length > 0) {
        throw new Error(
          `provider "${id}" is still used by ${String(users.length)} model(s): ${users.join(', ')}`,
        )
      }
      await deps.store.providers.delete(id)
      await deps.accounts.forget(id)
    },

    /** The connection test: the same listing, but a failure is never papered over by the fallback. */
    testProvider: async ({ providerId }) => (await fetchModels({ providerId })).result,

    /**
     * Idempotent by construction and never throws, because a caller that has
     * given up must not have to handle an error from giving up. An id nothing
     * runs under yet leaves a short-lived tombstone (the call may still be in
     * its budget check); the running ids are deleted by the dispatch's own
     * `finally`, never here — one owner.
     */
    cancel: async ({ requestId }) => {
      const controller = inFlight.get(requestId)
      if (controller !== undefined) {
        controller.abort()
        deps.logger?.debug('llm generation cancelled by its caller', { meta: { requestId } })
        return
      }
      const nodeId = remoteInFlight.get(requestId)
      if (nodeId === undefined) {
        // Nothing running under this id yet: stop it when it arrives.
        earlyCancels.cancel(requestId)
        return
      }
      if (deps.runtime === undefined) return
      try {
        await deps.runtime.cancel(nodeId, requestId)
        deps.logger?.debug('llm node-side generation cancelled by its caller', {
          meta: { requestId, nodeId },
        })
      } catch (err) {
        // Giving up must never throw at the caller; the node's own bound is
        // the backstop. Said out loud, because the model is still busy.
        deps.logger?.warn('llm cancel could not reach the node running the generation', {
          meta: { requestId, nodeId, error: err instanceof Error ? err.message : String(err) },
        })
      }
    },

    getDefaults: async () => deps.watch.statuses(),
    setDefault: async ({ selector, profileId }) => {
      if (profileId !== null) await deps.watch.requireUsable(selector, profileId)
      await deps.defaults.set(selector, profileId)
      deps.watch.changed()
    },

    declareAbility: async ({ profileId, ability, on }) => {
      const profile = await deps.store.getById(profileId)
      if (profile === null) return { status: 'refused', reason: 'profile-missing' }
      if (ability === 'pictures' && profile.kind === 'apple-foundation') {
        return { status: 'refused', reason: 'node-reports-it' }
      }
      const known = profile.abilities.find((state) => state.ability === ability)
      const tableSaysNo = ability === 'pictures' && (await tableSaysTextOnly(profile))
      const mayBeOn = known !== undefined && (known.on || mayBeSwitchedOn(known, { tableSaysNo }))
      if (known !== undefined && on && !mayBeOn) {
        return { status: 'refused', reason: 'test-needed' }
      }
      const state: AiAbilityState =
        known === undefined
          ? { ability, origin: 'declared', on: false, test: null }
          : { ...known, on: on && mayBeOn }
      await deps.store.setAbility(profileId, state)
      deps.watch.changed(profileId)
      return { status: 'saved', state }
    },
    runAbilityTest: async ({ profileId, ability, confirmOnline }) => {
      const result = await abilityTests.run({
        profileId,
        ability,
        confirmOnline: confirmOnline === true,
      })
      if (result.status === 'done') deps.watch.changed(profileId)
      return result
    },

    getUsage: async (filter) => deps.usage.rollup(filter),

    listModelCatalog: async () => [...(deps.catalog ?? [])],

    listRuntimeNodes: async () => {
      const runtime = requireRuntime(deps.runtime)
      const nodeIds = await runtime.listRuntimeNodeIds()
      const nodes = await Promise.all(
        nodeIds.map(async (nodeId): Promise<LlmRuntimeNode> => {
          const [statusRes, diskRes, appleRes] = await Promise.allSettled([
            runtime.status(nodeId),
            runtime.getDiskUsage(nodeId),
            runtime.appleAvailability(nodeId),
          ])
          // This page asks every node anyway; its answer keeps the mirror warm.
          if (appleRes.status === 'fulfilled') deps.appleNodes?.observe(nodeId, appleRes.value)
          if (statusRes.status === 'rejected') {
            return {
              nodeId,
              reachable: false,
              error:
                statusRes.reason instanceof Error
                  ? statusRes.reason.message
                  : String(statusRes.reason),
            }
          }
          return {
            nodeId,
            reachable: true,
            status: statusRes.value,
            ...(diskRes.status === 'fulfilled' ? { disk: diskRes.value } : {}),
            // A node that did not answer carries no `apple`: unknown, not absent.
            ...(appleRes.status === 'fulfilled' ? { apple: appleRes.value } : {}),
          }
        }),
      )
      return nodes
    },

    listNodeModels: async ({ nodeId }) => requireRuntime(deps.runtime).listLocalModels(nodeId),

    /**
     * Hugging Face reference → a pinned `ManagedModelRef`, on the HUB.
     *
     * Never throws: a refusal ("this repo has 24 quantizations", "this is
     * gated", "23 GB is over the ceiling") is an ANSWER the operator has to
     * read and act on, and turning it into a tRPC error would reduce all of
     * them to a red toast with no candidate list and no override.
     */
    resolveModelRef: async ({ ref, maxBytes }) => {
      // Anonymous: Dominevo never sends a Hugging Face credential.
      const outcome = await resolveHfReference(ref, {
        ...(maxBytes !== undefined ? { maxBytes } : {}),
      })
      if (!outcome.ok) {
        deps.logger?.info('llm model reference refused', {
          meta: { ref, code: outcome.error.code },
        })
        return {
          ok: false,
          code: outcome.error.code,
          message: outcome.error.message,
          ...(outcome.error.candidates !== undefined
            ? { candidates: [...outcome.error.candidates] }
            : {}),
          // `too-large` is the only refusal the operator can overrule, and it
          // is the only one that carries the number to overrule it WITH.
          ...(outcome.error.requiredBytes !== undefined
            ? { requiredBytes: outcome.error.requiredBytes }
            : {}),
        }
      }
      const { resolution } = outcome
      deps.logger?.info('llm model reference resolved', {
        meta: {
          ref,
          repo: resolution.repo,
          quantization: resolution.quantization,
          purpose: resolution.purpose,
          totalBytes: resolution.totalBytes,
        },
      })
      return {
        ok: true,
        model: {
          kind: 'url',
          url: resolution.main.url,
          ...(resolution.main.sha256 !== undefined ? { sha256: resolution.main.sha256 } : {}),
          label: resolution.label,
          sizeBytes: resolution.main.sizeBytes,
          extraFiles: resolution.extras.map((e) => ({
            url: e.url,
            filename: e.filename,
            sizeBytes: e.sizeBytes,
            ...(e.sha256 !== undefined ? { sha256: e.sha256 } : {}),
          })),
        },
        label: resolution.label,
        repo: resolution.repo,
        quantization: resolution.quantization,
        purpose: resolution.purpose,
        totalBytes: resolution.totalBytes,
        extraFilenames: resolution.extras.map((e) => e.filename),
      }
    },

    installModel: async ({ nodeId, model }) => {
      const runtime = requireRuntime(deps.runtime)
      try {
        await runtime.installModel(nodeId, model)
      } catch (err) {
        // Egress-restricted node: the target could not fetch the artifact.
        // Fall back to the hub→node model-distributor relay (spec §4.2).
        if (deps.distributeModel === undefined) throw err
        deps.logger?.warn('direct install failed; relaying via model-distributor', {
          meta: { nodeId, error: err instanceof Error ? err.message : String(err) },
        })
        await deps.distributeModel(nodeId, model)
      }
    },

    deleteModel: async ({ nodeId, file }) => {
      await requireRuntime(deps.runtime).deleteModel(nodeId, file)
    },

    getRuntimeStatus: async ({ profileId }) => {
      const { runtime } = await resolveManagedProfile(profileId)
      return requireRuntime(deps.runtime).status(runtime.nodeId)
    },

    startRuntime: async ({ profileId }) => {
      const { runtime } = await resolveManagedProfile(profileId)
      return requireRuntime(deps.runtime).ensureStarted(runtime.nodeId, runtime)
    },

    stopRuntime: async ({ profileId }) => {
      const { runtime } = await resolveManagedProfile(profileId)
      await requireRuntime(deps.runtime).stopRuntime(runtime.nodeId)
    },
  }

  const people: PeopleOps = {
    run: (request) =>
      runOn(
        request.profile,
        {
          consumer: AI_ASSIST_CONSUMER,
          system: request.system,
          prompt: request.prompt,
          ...(request.jsonSchema !== undefined ? { jsonSchema: request.jsonSchema } : {}),
          ...(request.maxTokens !== undefined ? { maxTokens: request.maxTokens } : {}),
          retry: { enabled: false, maxAttempts: 1 },
          requestId: request.requestId,
        },
        undefined,
        true,
      ),
    cancel: (requestId) => provider.cancel({ requestId }),
    stream: async (request, opts) => {
      const { profile } = request
      if (runsOnNode(profile)) return { kind: 'unsupported' }
      const lock = secretLockOf(profile)
      if (lock !== null) {
        deps.logger?.warn('llm profile secret unavailable; stream not opened', {
          meta: { profileId: profile.id, consumer: AI_ASSIST_CONSUMER, reason: lock },
        })
        return { kind: 'provider-error', code: 'unavailable', message: SECRET_LOCKED_MESSAGE }
      }
      return deps.client.openStream(
        {
          profile,
          system: request.system,
          history: request.history,
          ...(request.images !== undefined ? { images: request.images } : {}),
          ...(request.functions !== undefined ? { functions: request.functions } : {}),
          ...(request.steps !== undefined ? { steps: request.steps } : {}),
          ...(request.answerNow !== undefined ? { answerNow: request.answerNow } : {}),
          ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
          prompt: request.prompt,
          maxTokens: request.maxTokens,
          retry: { enabled: false, maxAttempts: 1 },
          noRedirect: true,
          signal: opts.signal,
        },
        opts,
      )
    },
  }

  return { provider, profiles: profileOps, people }
}
