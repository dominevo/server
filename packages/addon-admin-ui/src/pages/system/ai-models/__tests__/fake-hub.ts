/**
 * A hub in memory for the specs of the AI page: what it holds is set per spec, what it was asked to
 * write is recorded, and it applies nothing on its own.
 * Imports nothing of the library: the mock factories load it before the library is there.
 */
import type {
  IntegrationTestConnectionResult,
  AiAbilityState,
  AiAssistPolicyView,
  AiAssistPolicyWrite,
  AiAssistPolicyWriteResult,
  LlmDeclareAbilityResult,
  LlmDefaultStatus,
  LlmListModelsResult,
  LlmProvider,
  LlmRunAbilityTestResult,
} from '@dominevo/types'
import { abilitiesOf, abilityIsOn } from '@dominevo/types'
import { vi } from 'vitest'
import { ability, entryOf, onlineVerdict, localVerdict, providerOf, viewOf } from './fixtures'

export interface FakeRecord {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly configured: boolean
  readonly enabled: boolean
  readonly formValues: Readonly<Record<string, unknown>>
}

export function recordOf(
  id: string,
  name: string,
  providerId: string,
  abilities: readonly AiAbilityState[] = [ability('chat')],
  enabled = true,
): FakeRecord {
  return {
    id,
    name,
    kind: 'llm-profile',
    configured: true,
    enabled,
    formValues: { providerId, model: `${id}-model`, abilities },
  }
}

type Presence = 'pending' | 'present' | 'absent' | 'unknown'

export interface HubState {
  presence: Presence
  assistant: Presence
  records: readonly FakeRecord[]
  recordsFail: boolean
  providers: readonly LlmProvider[]
  policy: AiAssistPolicyView | 'pending' | 'failed'
}

/** Refuses what the hub refuses of a model that ENTERS a list; what stands in one is left alone. */
function answerOf(write: AiAssistPolicyWrite): AiAssistPolicyWriteResult {
  if (typeof hub.policy === 'string') throw new Error('no answer')
  const { policy, verdict } = hub.policy
  const before = policy.automatic['chat'] ?? []
  const refused = (
    reason: Extract<AiAssistPolicyWriteResult, { status: 'refused' }>['reason'],
    model: string,
  ): AiAssistPolicyWriteResult => ({ status: 'refused', reason, models: [model] })
  if (write.revision !== hub.policy.revision) {
    return { status: 'refused', reason: 'policy-changed', models: [] }
  }
  for (const model of write.automatic['chat'] ?? []) {
    const record = hub.records.find(({ id }) => model === `ai:${id}`)
    const judged = verdict.profiles.find((one) => one.model === model)
    const shown = write.onlineDestinations[model]
    if (record === undefined) return refused('profile-missing', model)
    const entering = !before.includes(model)
    if (entering && !abilityIsOn(abilitiesOf(record.formValues['abilities']), 'chat')) {
      return refused('ability-off', model)
    }
    if (judged?.reach !== 'hub-cloud') continue
    if (shown === undefined && entering) return refused('online-not-shown', model)
    if (shown !== undefined && shown.fingerprint !== judged.destination?.fingerprint) {
      return refused('destination-changed', model)
    }
  }
  return { status: 'saved' }
}

const cloud = providerOf('cloud', {
  providerType: 'vendor',
  name: 'Example Cloud',
  online: true,
  hasKey: true,
})
const home = providerOf('home', { name: 'Home box' })

const initial = (): HubState => ({
  presence: 'present',
  assistant: 'present',
  records: [
    recordOf('oak', 'Oak 30', 'home'),
    recordOf('birch', 'Birch 14', 'home', [
      ability('chat'),
      ability('pictures', { origin: 'declared', on: false }),
    ]),
    recordOf('wide', 'Wide Horizon', 'cloud', [ability('chat'), ability('pictures')]),
  ],
  recordsFail: false,
  providers: [home, cloud],
  policy: viewOf([localVerdict('oak'), localVerdict('birch'), onlineVerdict('wide')], {
    automatic: { chat: ['ai:oak'] },
    features: { 'ai:oak': ['home-questions', 'home-changes'] },
  }),
})

export const hub: HubState = initial()

interface AbilityCall {
  readonly addonId: string
  readonly profileId: string
  readonly ability: string
}

export const calls = {
  getPolicy: vi.fn(async (): Promise<AiAssistPolicyView> => {
    if (hub.policy === 'pending') return new Promise<never>(() => {})
    if (hub.policy === 'failed') throw new Error('no answer')
    return hub.policy
  }),
  setPolicy: vi.fn(async (i: AiAssistPolicyWrite) => answerOf(i)),
  testInstance: vi.fn(
    async (_i: { readonly id: string }): Promise<IntegrationTestConnectionResult> => ({
      success: true,
      status: 'validated',
    }),
  ),
  restart: vi.fn(async (_i: { readonly addonId: string }): Promise<void> => {}),
  getDefaults: vi.fn(async (): Promise<readonly LlmDefaultStatus[]> => []),
  setDefault: vi.fn(async (): Promise<void> => {}),
  declareAbility: vi.fn(
    async (i: AbilityCall & { readonly on: boolean }): Promise<LlmDeclareAbilityResult> => ({
      status: 'saved',
      state: ability(i.ability, { on: i.on }),
    }),
  ),
  runAbilityTest: vi.fn(
    async (
      i: AbilityCall & { readonly confirmOnline?: boolean },
    ): Promise<LlmRunAbilityTestResult> => {
      const test = { outcome: 'passed', at: 1, ms: 1800, model: 'm' } as const
      return { status: 'done', test, state: ability(i.ability, { origin: 'tested', test }) }
    },
  ),
  listModels: vi.fn(
    async (): Promise<LlmListModelsResult> => ({
      ok: true,
      source: 'live',
      models: [{ id: 'sees', label: 'Sees 7', features: { vision: true } }, { id: 'quiet' }],
    }),
  ),
  createInstance: vi.fn(async () => ({ id: 'new' })),
  setEnabled: vi.fn((_i: { readonly id: string; readonly enabled: boolean }): void => {}),
  deleteInstance: vi.fn(async () => ({ ok: true })),
}

/** Back to the start, answers included: a spec changes only what it is about. */
export function resetHub(): void {
  Object.assign(hub, initial())
  for (const call of Object.values(calls)) call.mockReset()
}

const CATALOG = [entryOf('openai-compatible'), entryOf('vendor', { cloud: true })]
const NODES = [{ id: 'node-1', name: 'Attic box' }]

const system = {
  trpcClient: {
    llm: {
      getDefaults: { query: calls.getDefaults },
      setDefault: { mutate: calls.setDefault },
      declareAbility: { mutate: calls.declareAbility },
      runAbilityTest: { mutate: calls.runAbilityTest },
      listModels: { mutate: calls.listModels },
      listProviders: { query: async () => hub.providers },
      listProviderCatalog: { query: async () => CATALOG },
    },
    aiAssist: { getPolicy: { query: calls.getPolicy }, setPolicy: { mutate: calls.setPolicy } },
    integrationInstances: {
      describe: {
        query: async () => ({
          instanceMode: 'multiple',
          kind: 'profile',
          canTest: true,
          kinds: [{ id: 'llm-profile', label: 'Model profile', functionCap: 'llm' }],
        }),
      },
      listInstances: {
        query: async () => {
          if (hub.recordsFail) throw new Error('no answer')
          return hub.records
        },
      },
      getInstance: {
        query: async ({ id }: { readonly id: string }) =>
          hub.records.find((record) => record.id === id) ?? null,
      },
      createInstance: { mutate: calls.createInstance },
      deleteInstance: { mutate: calls.deleteInstance },
      testInstance: { mutate: calls.testInstance },
    },
  },
}

const PROVIDES = { data: [{ addonId: 'ai', isActive: true }], error: null, refetch: vi.fn() }
const ADDONS = { data: [{ manifest: { id: 'ai', name: 'AI' } }] }

/** What replaces the hub in `@dominevo/ui-library`; every component stays the real one. */
export const hubHooks = {
  useSystem: () => system,
  useCapabilityPresence: (name: string): Presence =>
    name === 'ai-assist' ? hub.assistant : hub.presence,
  useAddonsListCapabilityProviders: () => PROVIDES,
  useAddonsList: () => ADDONS,
  useClusterNodes: () => ({ nodes: NODES }),
  useAddonsRestartAddon: () => ({ mutateAsync: calls.restart, isPending: false }),
  useEventInvalidation: () => undefined,
  useIntegrationInstancesSetInstanceEnabled: () => ({ mutate: calls.setEnabled, isPending: false }),
  useInstancesOfCap: () => ({ data: [], isLoading: false, isError: false, isSuccess: true }),
}

/** `t` as the page sees it: the English text, with its values in it. */
export const translation = {
  useTranslation: () => ({
    t: (key: string, fallback?: unknown, vars?: Readonly<Record<string, unknown>>): string => {
      const template = typeof fallback === 'string' ? fallback : key
      return template.replace(/\{\{(\w+)\}\}/g, (whole, name: string) =>
        vars !== undefined && name in vars ? String(vars[name]) : whole,
      )
    },
    i18n: { language: 'en' },
  }),
}
