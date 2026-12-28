/** Invented models, accounts and policy answers for the specs of this folder. */
import type {
  AiAbilityState,
  AiAssistPolicyView,
  AiAssistProfileVerdict,
  LlmProvider,
  LlmProviderCatalogEntry,
} from '@dominevo/types'
import type { InstanceRow } from '../../../../components/instances/instances-model'
import type { AiModel } from '../model-facts'

export const ability = (
  word: string,
  over: Partial<AiAbilityState> = {},
): AiAbilityState => ({ ability: word, origin: 'table', on: true, test: null, ...over })

export const failedTest = {
  outcome: 'failed',
  at: 1,
  ms: 3100,
  model: 'm',
  reason: 'wrong-answer',
} as const

export const passedTest = { outcome: 'passed', at: 1, ms: 1800, model: 'm' } as const

export function rowOf(id: string, name: string, over: Partial<InstanceRow> = {}): InstanceRow {
  return {
    kind: 'instance',
    key: `ai:${id}`,
    addonId: 'ai',
    providerName: 'AI',
    id,
    name,
    configured: true,
    enabled: true,
    status: undefined,
    canTest: true,
    ...over,
  }
}

export function providerOf(id: string, over: Partial<LlmProvider> = {}): LlmProvider {
  return {
    id,
    addonId: 'ai',
    providerType: 'openai-compatible',
    name: id,
    providerConfig: {},
    hasKey: false,
    online: false,
    usesYourData: false,
    quota: null,
    quotaState: null,
    ...over,
  }
}

export function entryOf(
  type: string,
  over: Partial<LlmProviderCatalogEntry> = {},
): LlmProviderCatalogEntry {
  return {
    type,
    label: type,
    iconUrl: '',
    wire: 'openai',
    kind: 'openai-compatible',
    cloud: false,
    baseUrlEditable: true,
    keyRequired: false,
    nodeHosted: false,
    connectionSchema: { sections: [] },
    features: { vision: true, tools: true, streaming: true },
    visionEditable: true,
    modelCatalog: 'fetch',
    profileFields: [],
    fallbackModels: [],
    ...over,
  }
}

export function modelOf(id: string, over: Partial<AiModel> = {}): AiModel {
  const name = over.name ?? id
  return {
    ref: `ai:${id}`,
    row: rowOf(id, name),
    name,
    modelId: `${id}-model`,
    enabled: true,
    provider: undefined,
    online: false,
    cost: null,
    where: 'Hub',
    abilities: [ability('chat')],
    features: [],
    verdict: localVerdict(id),
    nodeSaysPictures: false,
    ...over,
  }
}

export function localVerdict(
  id: string,
  over: Partial<AiAssistProfileVerdict> = {},
): AiAssistProfileVerdict {
  return {
    model: `ai:${id}`,
    reach: 'hub-local',
    destination: {
      providerType: 'openai-compatible',
      address: 'http://192.0.2.20/v1',
      fingerprint: `print-${id}`,
    },
    onlinePermitted: false,
    blockedBy: null,
    ...over,
  }
}

export function onlineVerdict(
  id: string,
  over: Partial<AiAssistProfileVerdict> = {},
): AiAssistProfileVerdict {
  return localVerdict(id, {
    reach: 'hub-cloud',
    destination: {
      providerType: 'openai-compatible',
      address: `https://${id}.example.com/v1`,
      fingerprint: `print-${id}`,
    },
    blockedBy: 'cloud-not-allowed',
    ...over,
  })
}

export function viewOf(
  profiles: readonly AiAssistProfileVerdict[],
  policy: Partial<AiAssistPolicyView['policy']> = {},
): AiAssistPolicyView {
  return {
    policy: {
      automatic: { chat: [] },
      features: {},
      runsPerMinute: 7,
      concurrentPerPerson: 2,
      dailyTokensPerPerson: null,
      maxInputChars: 6000,
      maxOutputChars: 4000,
      maxBatch: 20,
      ...policy,
    },
    revision: 'r1',
    verdict: { profiles: [...profiles], servedToPeople: true },
  }
}
