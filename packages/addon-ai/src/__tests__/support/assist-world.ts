/**
 * The hub side of `ai-assist` for specs: the REAL profile store, policy store, usage store, llm
 * provider (`people` path) and runner over the in-memory records, with only the transport
 * scripted. What a spec asserts about "the model was not called" is therefore the request the
 * real provider would have sent.
 */
import {
  AI_ASSIST_FEATURE,
  AI_ASSIST_POLICY_DEFAULTS,
  type AiAssistPolicy,
  type AiAssistPolicyView,
  type AiAssistPolicyWrite,
  type AiAssistProfileVerdict,
  type CapCaller,
  type IAiAssistProvider,
  type ILlmProvider,
  type IScopedLogger,
  type LlmGenerateResult,
  type LlmProfile,
} from '@dominevo/types'
import type { AppleNodeView } from '../../apple-profile.js'
import { createAiAssistProvider } from '../../assist/assist-provider.js'
import { AssistBounds } from '../../assist/bounds.js'
import { ChoicesStore } from '../../assist/choices-store.js'
import {
  bindOnlineConsents,
  destinationOf,
  fingerprintSaltOf,
  type StoredAssistPolicy,
} from '../../assist/cloud-consent.js'
import { HomeFunctions, type HomeFunctionsPort } from '../../assist/home-functions.js'
import { refOf } from '../../assist/model-ids.js'
import { type AssistPolicyChange, AssistPolicyStore } from '../../assist/policy-store.js'
import { AssistRunner } from '../../assist/run.js'
import type { AccountStates } from '../../assist/served.js'
import type { LlmCallRequest, LlmClient, OpenStreamOptions } from '../../client/llm-client.js'
import { DefaultsStore } from '../../defaults-store.js'
import type { OwnCalls } from '../../own/own-calls.js'
import { assembleOwn, type OwnAssemblyDeps } from '../../own/own-assembly.js'
import { ProfileStore } from '../../profile-store.js'
import { accountsOver } from './accounts.js'
import { buildLlmProvider, type PeopleOps, type RuntimeClient } from '../../provider.js'
import type { OpenStreamOutcome } from '../../stream/model-stream.js'
import type { PeopleUsageReader, UsageRecorder } from '../../usage/usage-port.js'
import { UsageStore } from '../../usage/usage-store.js'
import { type FakeRecords, makeAiRecords } from './fake-records.js'
import { createTestLogger, type RecordedLogEntry } from './logger.js'
import { makeProfile } from './profile.js'
import { putProfile } from './put-profile.js'
import { QUIET_WATCH } from './quiet-watch.js'

export const ALICE: CapCaller = { userId: 'alice', isAdmin: false, features: [AI_ASSIST_FEATURE] }
export const BOB: CapCaller = { userId: 'bob', isAdmin: false, features: [AI_ASSIST_FEATURE] }
export const CAROL: CapCaller = { userId: 'carol', isAdmin: false, features: [AI_ASSIST_FEATURE] }

/** Everybody the hub knows, unless a spec says otherwise. */
export const EVERYBODY = [
  { id: 'alice', name: 'Alice' },
  { id: 'bob', name: 'Bob' },
  { id: 'carol', name: 'Carol' },
]

/** 2026-01-15 10:00:00 UTC: fourteen hours before the day turns. */
export const T0 = Date.UTC(2026, 0, 15, 10, 0, 0)

export const LOCAL_PROFILE = { id: 'p', baseUrl: 'http://ollama.lan:11434/v1' } as const
export const CLOUD_PROFILE = { id: 'p', baseUrl: 'https://llm.example.com/v1' } as const

/** The stored reference of the one profile most specs have. */
export const P = refOf('p')
/** Both things a model may do in the home, which a hub that had them before keeps. */
export const HOME_WORDS = ['home-questions', 'home-changes']

/** What an administrator's page sends: the policy as read, with every online destination it drew. */
export function writeOf(
  { policy, revision, verdict }: AiAssistPolicyView,
  over: Partial<AiAssistPolicyWrite> = {},
): AiAssistPolicyWrite {
  const onlineDestinations = Object.fromEntries(
    verdict.profiles.flatMap(({ model, reach, destination }) =>
      reach === 'hub-cloud' && destination !== null ? [[model, destination]] : [],
    ),
  )
  return { ...policy, revision, onlineDestinations, ...over }
}

/** One profile's row of the verdict. */
export function verdictOf(view: AiAssistPolicyView, ref: string = P): AiAssistProfileVerdict {
  const row = view.verdict.profiles.find(({ model }) => model === ref)
  if (row === undefined) throw new Error(`no verdict for ${ref}`)
  return row
}

export function okAnswer(
  text: string,
  usage: { inputTokens: number; outputTokens: number } = { inputTokens: 11, outputTokens: 4 },
  truncated = false,
): LlmGenerateResult {
  return { ok: true, text, model: 'm', usage, truncated, latencyMs: 5 }
}

export type ClientScript = (
  request: LlmCallRequest,
  index: number,
) => LlmGenerateResult | Promise<LlmGenerateResult>

/** What the model's stream does for a chat. */
export type StreamScript = (
  request: LlmCallRequest,
  opts: OpenStreamOptions,
) => OpenStreamOutcome | Promise<OpenStreamOutcome>

/** Answers when its request is aborted, the way the transport does. */
export function untilAborted(request: LlmCallRequest): Promise<LlmGenerateResult> {
  return new Promise((resolve) => {
    const aborted = (): void => resolve({ ok: false, code: 'timeout', message: 'aborted' })
    if (request.signal.aborted) aborted()
    else request.signal.addEventListener('abort', aborted, { once: true })
  })
}

let uuidCounter = 0
/** A fresh request id, as an app mints one. */
export function requestId(): string {
  uuidCounter += 1
  return `00000000-0000-4000-8000-${uuidCounter.toString(16).padStart(12, '0')}`
}

export interface AssistWorldOptions {
  /** `null` = no profile stored. */
  readonly profile?: Record<string, unknown> | null
  /** More profiles, in the chat list after the first, each with an id of its own. */
  readonly more?: readonly Record<string, unknown>[]
  readonly policy?: Partial<AiAssistPolicy>
  /** An administrator allowed the online profiles of the lists, where they go now. */
  readonly online?: boolean
  readonly accounts?: AccountStates
  readonly script?: ClientScript
  readonly stream?: StreamScript
  /** In place of the scripted transport: the real one, against a provider of the spec's own. */
  readonly client?: LlmClient
  /** The key of the hub's fingerprints, for a spec that needs the same ids every time. */
  readonly salt?: string
  readonly appleNodes?: Pick<AppleNodeView, 'get'>
  /** The hub's doors to read the home; absent = a hub without them. */
  readonly home?: HomeFunctionsPort
  readonly homeTimeoutMs?: number
  /** The services people link accounts with: a fake one, never a real address. */
  readonly ownWire?: Pick<OwnAssemblyDeps, 'fetchImpl' | 'connectImpl'>
  /** Everybody the hub knows. Default: Alice, Bob and Carol. */
  readonly people?: OwnAssemblyDeps['people']
  /** What the nodes answer, for a model that runs on one. */
  readonly runtime?: RuntimeClient
  /** Wraps the usage reader, to make a read fail. */
  readonly usageReader?: (real: PeopleUsageReader) => PeopleUsageReader
  /** Wraps the policy store's read, to make it fail. */
  readonly failPolicyRead?: () => boolean
  /** Makes the profile store's read fail. */
  readonly failProfileRead?: () => boolean
  /** Stands between the hub and the profile store's read, to answer something else. */
  readonly profileRead?: (read: () => Promise<LlmProfile | null>) => Promise<LlmProfile | null>
}

export interface AssistWorld {
  readonly provider: IAiAssistProvider
  /** The administrator's `llm` surface over the same engine. */
  readonly llm: ILlmProvider
  readonly runner: AssistRunner
  /** The two ways to a model: the profiles of the house, and the accounts of people. */
  readonly people: PeopleOps
  readonly ownCalls: OwnCalls
  readonly calls: LlmCallRequest[]
  /** The chats that reached the model. */
  readonly streams: LlmCallRequest[]
  readonly logs: readonly RecordedLogEntry[]
  readonly logger: IScopedLogger
  readonly world: FakeRecords
  readonly store: ProfileStore
  readonly policy: AssistPolicyStore
  readonly usage: UsageStore
  /** Replace the stored profile (the administrator edits it). */
  putProfile(overrides: Record<string, unknown>): Promise<LlmProfile>
  advance(ms: number): void
  now(): number
  /** A new runner and bounds over the same stores: the hub restarted. */
  restart(): AssistWorld
}

export async function makeAssistWorld(options: AssistWorldOptions = {}): Promise<AssistWorld> {
  const world = await makeAiRecords()
  const { logger, entries } = createTestLogger()
  const store = ProfileStore.of(world.records, logger)
  const defaults = DefaultsStore.of(world.records)
  const usage = UsageStore.of(world.records, logger)
  const policy = AssistPolicyStore.of(world.records, logger)
  const choices = ChoicesStore.of(world.records)
  const calls: LlmCallRequest[] = []
  const streams: LlmCallRequest[] = []
  const script: ClientScript = options.script ?? (() => okAnswer('answer'))
  const client: LlmClient = options.client ?? {
    supports: (kind) => kind === 'openai' || kind === 'openai-compatible',
    generate: async (request) => {
      calls.push(request)
      return script(request, calls.length - 1)
    },
    openStream: async (request, opts) => {
      streams.push(request)
      return options.stream?.(request, opts) ?? { kind: 'unsupported' }
    },
  }
  let nowMs = T0
  const now = (): number => nowMs
  const accounts = accountsOver(world.records, store.providers, now)

  const store_put = async (overrides: Record<string, unknown>): Promise<LlmProfile> => {
    const profile = makeProfile(overrides)
    await putProfile(store, profile)
    return profile
  }
  const { more = [] } = options
  if (options.profile !== null) await store_put(options.profile ?? LOCAL_PROFILE)
  for (const profile of more) await store_put(profile)
  const listed = [...(options.profile === null ? [] : [P]), ...more.map(({ id }) => refOf(`${id}`))]
  const initial: AiAssistPolicy = {
    ...AI_ASSIST_POLICY_DEFAULTS,
    automatic: { chat: listed },
    features: Object.fromEntries(listed.map((ref) => [ref, HOME_WORDS])),
    ...options.policy,
  }
  if (options.salt !== undefined) {
    const fixed = options.salt
    await policy.update(async (current) => ({ ...current, fingerprintSalt: fixed }))
  }
  const salt = await fingerprintSaltOf(policy)
  if (options.online === true) {
    // Saved the way the administrator's save stores it: a permission is bound to its destination.
    const shown = Object.fromEntries(
      (await store.list()).flatMap((profile) => {
        const destination = destinationOf(profile, salt)
        return destination === null ? [] : [[refOf(profile.id), destination]]
      }),
    )
    const bound = await bindOnlineConsents(
      initial,
      shown,
      await policy.read(),
      store,
      salt,
      (profile) => accounts.quotaMissing(profile),
    )
    if (!bound.ok) throw new Error(`the world could not bind its own policy: ${bound.reason}`)
    await policy.update(async () => bound.stored)
  } else {
    await policy.update(async (current) => ({ ...current, ...initial }))
  }

  // The hub's own callers account through this; a person's run must not.
  const llmUsage: UsageRecorder = {
    record: async () => {
      throw new Error('a person run wrote a usage row through the llm path')
    },
    rollup: async () => [],
  }
  const { people, provider: llm } = buildLlmProvider({
    watch: QUIET_WATCH,
    store,
    defaults,
    accounts,
    client: accounts.metered(client),
    ...(options.runtime !== undefined ? { runtime: options.runtime } : {}),
    usage: llmUsage,
    logger,
  })
  const policyAccess = {
    read: async (): Promise<StoredAssistPolicy> => {
      if (options.failPolicyRead?.() === true) throw new Error('settings store is closed')
      return policy.read()
    },
    update: (change: AssistPolicyChange): Promise<StoredAssistPolicy | null> =>
      policy.update(change),
  }
  const profiles = {
    getById: async (id: string): Promise<LlmProfile | null> => {
      if (options.failProfileRead?.() === true) throw new Error('settings store is closed')
      const read = (): Promise<LlmProfile | null> => store.getById(id)
      return options.profileRead === undefined ? read() : options.profileRead(read)
    },
    list: async (): Promise<LlmProfile[]> => {
      if (options.failProfileRead?.() === true) throw new Error('settings store is closed')
      const { profileRead } = options
      const all = await store.list()
      if (profileRead === undefined) return all
      const seen: LlmProfile[] = []
      for (const profile of all) {
        const read = await profileRead(async () => profile)
        if (read !== null) seen.push(read)
      }
      return seen
    },
  }
  const reader = options.usageReader?.(usage) ?? usage

  const build = (): AssistWorld => {
    const own = assembleOwn({
      records: world.records,
      secrets: world.keychain.access,
      choices,
      salt: () => fingerprintSaltOf(policy),
      people: options.people ?? (async () => EVERYBODY),
      logger,
      now,
      // A spec that names no service reaches none.
      fetchImpl: options.ownWire?.fetchImpl ?? (() => Promise.reject(new Error('no service'))),
      ...(options.ownWire?.connectImpl !== undefined
        ? { connectImpl: options.ownWire.connectImpl }
        : {}),
    })
    const served = {
      own: own.served,
      policy: policyAccess,
      profiles,
      logger,
      accounts: options.accounts ?? accounts,
      ...(options.appleNodes !== undefined ? { appleNodes: options.appleNodes } : {}),
    }
    let minted = 0
    const runner = new AssistRunner({
      ...served,
      people,
      ownCalls: own.calls,
      bounds: new AssistBounds({ usage: reader, now }),
      usage,
      now,
      ...(options.home !== undefined
        ? {
            home: new HomeFunctions({
              port: options.home,
              logger,
              now,
              ...(options.homeTimeoutMs !== undefined ? { timeoutMs: options.homeTimeoutMs } : {}),
            }),
          }
        : {}),
      mintId: () => {
        minted += 1
        return `hub-minted-${minted}`
      },
    })
    const provider = createAiAssistProvider({
      ...served,
      runner,
      usage: reader,
      choices,
      ownMethods: own.methodsFor(runner),
    })
    return {
      provider,
      llm,
      runner,
      people,
      ownCalls: own.calls,
      calls,
      streams,
      logs: entries,
      logger,
      world,
      store,
      policy,
      usage,
      putProfile: store_put,
      advance: (ms) => {
        nowMs += ms
      },
      now,
      restart: build,
    }
  }
  return build()
}

/** Every row of every kind, as stored. */
export function storedText(world: FakeRecords): string {
  const rows: unknown[] = []
  for (const [kind, table] of world.tables) {
    for (const [id, row] of table) rows.push({ kind, id, data: row.data })
  }
  return JSON.stringify(rows)
}
