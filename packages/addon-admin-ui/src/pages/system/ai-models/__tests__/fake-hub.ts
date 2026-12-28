/**
 * A hub in memory for the specs of the AI page: what it holds is set per spec, what it was asked to
 * write is recorded, and it applies nothing on its own.
 * Imports nothing of the library: the mock factories load it before the library is there.
 */
import type {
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
import { vi } from 'vitest'
import { ability, onlineVerdict, localVerdict, providerOf, viewOf } from './fixtures'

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

const cloud = providerOf('cloud', { name: 'Example Cloud', online: true, hasKey: true })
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
  setPolicy: vi.fn(
    async (_i: AiAssistPolicyWrite): Promise<AiAssistPolicyWriteResult> => ({ status: 'saved' }),
  ),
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

const system = {
  trpcClient: {
    llm: {
      getDefaults: { query: calls.getDefaults },
      setDefault: { mutate: calls.setDefault },
      declareAbility: { mutate: calls.declareAbility },
      runAbilityTest: { mutate: calls.runAbilityTest },
      listModels: { mutate: calls.listModels },
      listProviders: { query: async () => hub.providers },
      listProviderCatalog: { query: async () => [] },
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
