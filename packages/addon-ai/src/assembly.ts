/**
 * Registration assembly (the hub/agent split, spec §1). Every node running
 * addon-ai registers `ai-engine-runtime`; ONLY the hub also registers `ai-engines`, which manages
 * them all, and the consumer `llm` surface (profiles/usage need outbound internet + API keys).
 * Extracted from the addon class so the split + seeding is unit-testable
 * without a full AddonContext.
 */
import {
  type AiEngineId,
  aiAssistCapability,
  aiEngineRuntimeCapability,
  aiEnginesCapability,
  type IAiEngineRuntimeProvider,
  type ILlmProvider,
  type IScopedLogger,
  integrationInstancesCapability,
  isHydrationPending,
  llmCapability,
  nodeRemovalHookCapability,
  type ProviderRegistration,
  type RecordsAccess,
  type SecretsAccess,
} from '@dominevo/types'
import type { ModelRooms } from '@dominevo/types/node'
import { migrateToAbilities } from './abilities/migrate.js'
import { AppleNodeMirror } from './apple-node-mirror.js'
import { createAiAssistProvider } from './assist/assist-provider.js'
import { AssistBounds } from './assist/bounds.js'
import { fingerprintSaltOf } from './assist/cloud-consent.js'
import { ChoicesStore } from './assist/choices-store.js'
import { HomeFunctions, type HomeFunctionsPort } from './assist/home-functions.js'
import { AssistPolicyStore } from './assist/policy-store.js'
import { AssistRunner } from './assist/run.js'
import { createLlmClient, type LlmClient } from './client/llm-client.js'
import { type AlertsPort, DefaultWatch } from './default-watch.js'
import { DefaultsStore } from './defaults-store.js'
import { createEnginesProvider } from './engines/engines-provider.js'
import { ModelPreparer } from './engines/model-preparer.js'
import { createLlmInstances } from './instances.js'
import { createNodeRemovalHook } from './node-removal.js'
import { assembleOwn, type OwnAssemblyDeps } from './own/own-assembly.js'
import { ProfileStore } from './profile-store.js'
import { buildLlmProvider, type RuntimeClient } from './provider.js'
import { ProviderAccounts } from './provider-accounts.js'
import { QuotaBook } from './quota/quota-book.js'
import { aiRecordKinds } from './record-kinds.js'
import type { AppleFmBackend } from './runtime/apple/afm-backend.js'
import { residentBytesOf } from './runtime/engine-memory.js'
import type { LlamaSupervisor } from './runtime/llama-supervisor.js'
import { LLM_MODEL_CATALOG } from './runtime/llm-model-catalog.js'
import { ModelPreparations } from './runtime/model-preparations.js'
import { readNodeFacts } from './runtime/node-facts.js'
import { createAiEngineRuntimeProvider } from './runtime/runtime-provider.js'
import { createRuntimeClient, type RuntimeApi } from './runtime-client.js'
import { ChatStore } from './test-chat/chat-store.js'
import type { UsageRecorder } from './usage/usage-port.js'

export interface AiAssemblyDeps {
  readonly nodeId: string
  readonly isHub: boolean
  readonly logger: IScopedLogger
  readonly modelsDir: string
  /** The free space limit of the models folder of this node. */
  readonly rooms: Pick<ModelRooms, 'disk' | 'keepFreeBytes'>
  /** The hub's `ctx.records`, with the AI kinds already declared. Required on the hub; agents carry none. */
  readonly records?: Pick<RecordsAccess, 'kind' | 'owner'>
  /** The hub's keychain door, which also removes the keys of people's own accounts. Required on the hub. */
  readonly secrets?: Pick<SecretsAccess, 'delete'>
  /** The hub's people, by id and name. Throws when they cannot be read. */
  readonly people?: OwnAssemblyDeps['people']
  /** Overridable so a test can stand in for the services people link accounts with. */
  readonly ownWire?: Pick<OwnAssemblyDeps, 'fetchImpl' | 'connectImpl'>
  readonly supervisor: LlamaSupervisor
  readonly ensureEngine: (engine: AiEngineId, signal?: AbortSignal) => Promise<string>
  /** Memory an allocation could get on this node now; `null` = not measured. */
  readonly availableRamBytes: () => Promise<number | null>
  /** Overridable so a test can assert the request BODY the library emits. */
  readonly client?: LlmClient
  /** Present on the hub — the runtime client rides it. */
  readonly runtimeApi?: RuntimeApi
  /** The hub's alert centre, where administrators are told that a default does not work. */
  readonly alerts?: AlertsPort
  /** The hub's doors to read the home as the person a chat answers. Absent = chats without the home. */
  readonly homeFunctions?: HomeFunctionsPort
  /** Every node: Apple Foundation Models (answers unsupported-platform off darwin). */
  readonly apple?: AppleFmBackend
}

export interface AiAssembly {
  readonly registrations: ProviderRegistration[]
  readonly runtimeProvider: IAiEngineRuntimeProvider
  readonly llmProvider?: ILlmProvider
  /** Hub only, with a way to reach the nodes. */
  readonly runtimeClient?: RuntimeClient
  readonly store?: ProfileStore
  /** Hub only — the test-chat data-plane writes its own usage row through it,
   *  because a streamed generation never passes through `llmProvider.generate`
   *  and the usage row is the one durable trace a test call leaves. */
  readonly usage?: UsageRecorder
  /** Hub only: the transport that counts against the provider accounts. The test chat asks through it. */
  readonly client?: LlmClient
  readonly chats?: ChatStore
  /** Hub only: what people ask of the model. The `chat` data-plane runs its conversations on it. */
  readonly assist?: AssistRunner
}

export async function assembleAi(deps: AiAssemblyDeps): Promise<AiAssembly> {
  // ONE client per node, shared by the node-side runtime and (on the hub) the
  // consumer provider. It holds no per-call state — a provider instance is
  // built per profile inside it.
  const client = deps.client ?? createLlmClient()
  const runtimeLogger = deps.logger.child('ai-engine-runtime')
  const machine = { nodeId: deps.nodeId, logger: runtimeLogger, rooms: deps.rooms }
  const facts = () =>
    readNodeFacts({
      ...machine,
      availableRamBytes: deps.availableRamBytes,
      engineMemoryBytes: async () => {
        const { pid } = deps.supervisor.status()
        return pid === undefined ? 0 : residentBytesOf(pid)
      },
    })
  const runtimeProvider = createAiEngineRuntimeProvider({
    nodeId: deps.nodeId,
    modelsDir: deps.modelsDir,
    ensureBinary: () => deps.ensureEngine('llama-cpp'),
    supervisor: deps.supervisor,
    facts,
    preparations: new ModelPreparations({
      ...machine,
      modelsDir: deps.modelsDir,
      ensureEngine: deps.ensureEngine,
      facts,
    }),
    client,
    logger: runtimeLogger,
    ...(deps.apple !== undefined ? { apple: deps.apple } : {}),
  })
  const registrations: ProviderRegistration[] = [
    { capability: aiEngineRuntimeCapability, provider: runtimeProvider },
  ]

  if (!deps.isHub) {
    return { registrations, runtimeProvider }
  }

  const records = deps.records
  if (records === undefined) throw new Error('addon-ai (hub) needs ctx.records')
  const { UsageStore } = await import('./usage/usage-store.js')
  const store = ProfileStore.of(records, deps.logger.child('llm-profiles'))
  const defaults = DefaultsStore.of(records)
  const usage = UsageStore.of(records, deps.logger.child('llm-usage'))
  const chats = ChatStore.of(records, Date.now)
  await store.ensureSeeded()
  // Before anything serves a provider: a header value an older version stored in plain text.
  await store.providers.sealPlainHeaders()
  await store.relinkOrphans()
  const catalog = LLM_MODEL_CATALOG.map((m) => m.meta)
  await migrateToAbilities({ records, logger: deps.logger.child('llm-abilities'), catalog })

  // Everything the hub sends to a service online is counted, whoever asked for it. What a node runs
  // for itself is no account's.
  const accounts = new ProviderAccounts({
    providers: store.providers,
    profiles: store,
    book: new QuotaBook({
      kind: records.kind(aiRecordKinds['account-quotas']),
      logger: deps.logger.child('account-quotas'),
      now: Date.now,
    }),
  })
  const hubClient = accounts.metered(client)

  const runtimeClient =
    deps.runtimeApi !== undefined ? createRuntimeClient(deps.runtimeApi) : undefined
  // Read synchronously by dispatch; refreshed in the background by its own
  // readers (serve-and-revalidate), never awaited on a generation's path.
  const appleNodes =
    runtimeClient !== undefined
      ? new AppleNodeMirror({
          source: runtimeClient,
          logger: deps.logger.child('apple-nodes'),
        })
      : undefined
  const enginesLogger = deps.logger.child('ai-engines')
  const preparer =
    runtimeClient !== undefined
      ? new ModelPreparer({ runtime: runtimeClient, logger: enginesLogger })
      : undefined
  const watch = DefaultWatch.of(records, {
    store,
    defaults,
    logger: deps.logger.child('llm-defaults'),
    now: Date.now,
    // Until the registry answered, every switch reads as off: that breaks no default.
    hydrating: () => isHydrationPending(records.owner),
    ...(deps.alerts !== undefined ? { alerts: deps.alerts } : {}),
    ...(appleNodes !== undefined ? { appleNodes } : {}),
  })
  const {
    provider: llmProvider,
    profiles: profileOps,
    people,
  } = buildLlmProvider({
    store,
    defaults,
    watch,
    usage,
    accounts,
    client: hubClient,
    ...(runtimeClient !== undefined ? { runtime: runtimeClient } : {}),
    ...(appleNodes !== undefined ? { appleNodes } : {}),
    ...(preparer !== undefined ? { preparer } : {}),
    catalog,
    logger: deps.logger.child('llm'),
  })
  registrations.push({ capability: llmCapability, provider: llmProvider })
  registrations.push({
    capability: aiEnginesCapability,
    provider: createEnginesProvider({
      store,
      catalog,
      logger: enginesLogger,
      ...(runtimeClient !== undefined ? { runtime: runtimeClient } : {}),
      ...(preparer !== undefined ? { preparer } : {}),
      ...(appleNodes !== undefined ? { appleNodes } : {}),
    }),
  })
  // What PEOPLE may ask of the model (planning#1520). Hub only: the policy, the bounds and the
  // usage rows are the hub's, and a person's text never chooses the node it runs on.
  const assistLogger = deps.logger.child('ai-assist')
  const assistPolicy = AssistPolicyStore.of(records, assistLogger)
  const choices = ChoicesStore.of(records)
  const { secrets } = deps
  if (secrets === undefined) throw new Error('addon-ai (hub) needs ctx.secrets')
  const own = assembleOwn({
    records,
    secrets,
    choices,
    salt: () => fingerprintSaltOf(assistPolicy),
    people:
      deps.people ?? (() => Promise.reject(new Error('the people of the hub cannot be read'))),
    logger: assistLogger,
    now: Date.now,
    ...deps.ownWire,
  })
  const served = {
    own: own.served,
    policy: assistPolicy,
    profiles: store,
    accounts,
    logger: assistLogger,
    ...(appleNodes !== undefined ? { appleNodes } : {}),
  }
  const assist = new AssistRunner({
    ...served,
    people,
    ownCalls: own.calls,
    usage,
    bounds: new AssistBounds({ usage }),
    ...(deps.homeFunctions !== undefined
      ? {
          home: new HomeFunctions({
            port: deps.homeFunctions,
            logger: assistLogger,
            now: Date.now,
          }),
        }
      : {}),
  })
  registrations.push({
    capability: aiAssistCapability,
    provider: createAiAssistProvider({
      ...served,
      usage,
      runner: assist,
      choices,
      ownMethods: own.methodsFor(assist),
    }),
  })
  registrations.push({
    capability: integrationInstancesCapability,
    provider: createLlmInstances({
      store,
      profiles: profileOps,
      watch,
      ...(appleNodes !== undefined ? { appleNodes } : {}),
      ...(preparer !== undefined ? { preparer } : {}),
      records,
    }),
  })
  registrations.push({
    capability: nodeRemovalHookCapability,
    provider: createNodeRemovalHook({
      store,
      watch,
      logger: deps.logger.child('node-removal'),
    }),
  })

  return {
    registrations,
    runtimeProvider,
    llmProvider,
    ...(runtimeClient !== undefined ? { runtimeClient } : {}),
    store,
    usage,
    client: hubClient,
    chats,
    assist,
  }
}
