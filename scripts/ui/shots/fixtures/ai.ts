/**
 * System → AI (`/system/ai?tab=providers|profiles|runtimes|usage|test`; providers is
 * the default): five models (one that sees pictures, one declared to and not tested yet, two online
 * of which one is off), four accounts and machines, the assistant's policy,
 * the two purpose defaults, four runtime nodes (one ready, one downloading on
 * a Mac with Apple on-device, one stopped, one unreachable) and a week of usage
 * rollups. Invented data only.
 */
import { providerCatalog } from '../../../../packages/addon-ai/src/catalog/provider-catalog'
import { formSchemaOf } from '../../../../packages/addon-ai/src/instances'
import { descriptorOf } from '../../../../packages/addon-ai/src/kinds/descriptors'
import { defineFixtures } from './_define'
import { D, H, NOW } from './_time'

export const CHAT_ON = { ability: 'chat', origin: 'table', on: true, test: null }
const TEXT_ONLY = [CHAT_ON]
const SEES = [CHAT_ON, { ability: 'pictures', origin: 'server', on: true, test: null }]
const TO_TEST = [CHAT_ON, { ability: 'pictures', origin: 'declared', on: false, test: null }]

/** The one kind a profile has since profiles run on providers; the widget draws provider + model. */
const KINDS = [
  {
    id: 'llm-profile',
    label: 'Model profile',
    functionCap: 'llm',
    canTest: true,
    widgets: [{ id: 'ai/profile-provider-model', placement: 'connection' }],
  },
]

/** What the hub's node answers: one built-in model, which fits it. */
const MODEL_CATALOG = {
  status: 'ok',
  facts: {
    nodeId: 'hub',
    platform: 'linux',
    arch: 'x64',
    totalRamBytes: 32_000_000_000,
    availableRamBytes: 20_000_000_000,
    freeDiskBytes: 400_000_000_000,
    accelerators: ['cpu'],
    engines: [{ engine: 'llama-cpp', source: 'managed' }],
  },
  models: [
    {
      id: 'qwen2.5-vl-7b',
      label: 'Qwen2.5-VL 7B Instruct',
      family: 'qwen',
      abilities: ['chat', 'pictures'],
      languages: null,
      license: { weights: 'Apache-2.0', hosting: 'third-party' },
      recommendedFor: ['chat', 'pictures'],
      builds: [
        {
          id: 'qwen2.5-vl-7b@linux/x64',
          engine: 'llama-cpp',
          platform: 'linux/x64',
          accelerator: 'cpu',
          quantization: 'Q4_K_M',
          files: [
            {
              role: 'model',
              filename: 'qwen2.5-vl-7b.gguf',
              url: 'https://example.com/qwen2.5-vl-7b.gguf',
              sizeBytes: 4_680_000_000,
              sha256: '0'.repeat(64),
            },
          ],
          contextSizeDefault: 4096,
          fit: { fits: true, unknown: ['memory-needed'] },
          speed: null,
        },
      ],
    },
  ],
}

/** Invented people with an AI account of their own. */
const OWN_ACCOUNTS = {
  allowed: true,
  people: [
    { userId: 'u-anna', name: 'Anna', services: ['anthropic'] },
    { userId: 'u-marco', name: 'Marco', services: ['openai', 'google'] },
    { userId: 'u-sara', name: 'Sara', services: ['openai'] },
  ],
}

/** Invented accounts and machines: one account has declared limits, the other one rests. */
export const PROVIDERS = [
  {
    id: 'prov-managed',
    addonId: 'ai',
    providerType: 'managed-local',
    name: 'Hub',
    providerConfig: { nodeId: 'hub' },
    hasKey: false,
    online: false,
    usesYourData: false,
    quota: null,
    quotaState: null,
  },
  {
    id: 'prov-lmstudio',
    addonId: 'ai',
    providerType: 'openai-compatible',
    name: 'Living room Mac',
    providerConfig: { baseUrl: 'http://192.0.2.40:1234/v1' },
    hasKey: false,
    online: false,
    usesYourData: false,
    quota: null,
    quotaState: null,
  },
  {
    id: 'prov-openai',
    addonId: 'ai',
    providerType: 'openai-compatible',
    name: 'Example Cloud',
    // Two stored header values: the wire carries only that they are set.
    providerConfig: {
      baseUrl: 'https://cloud.example.com/v1',
      extraHeaders: [
        { name: 'X-Gateway-Key', value: '__redacted__' },
        { name: 'X-Team', value: '__redacted__' },
      ],
    },
    hasKey: true,
    online: true,
    usesYourData: false,
    quota: {
      freeOnly: false,
      windows: [
        {
          counts: 'requests',
          period: 'day',
          limit: 1000,
          reset: { kind: 'fixed', hour: 9, timeZone: 'Europe/Rome' },
        },
      ],
    },
    quotaState: {
      windows: [{ used: 212, resetsAt: NOW + 6 * H }],
      observed: [
        {
          name: 'tokens-minute',
          counts: 'tokens',
          limit: 200_000,
          remaining: 187_400,
          resetsAt: null,
          at: NOW - H,
        },
      ],
      resting: false,
      restingUntil: null,
    },
  },
  {
    id: 'prov-demo',
    addonId: 'ai',
    providerType: 'openai-compatible',
    name: 'Demo Service',
    providerConfig: { baseUrl: 'https://demo.example.org/v1' },
    hasKey: true,
    online: true,
    usesYourData: true,
    quota: {
      freeOnly: true,
      windows: [{ counts: 'requests', period: 'day', limit: 50, reset: { kind: 'rolling' } }],
    },
    quotaState: {
      windows: [{ used: 50, resetsAt: NOW + 2 * H }],
      observed: [],
      resting: true,
      restingUntil: NOW + 2 * H,
    },
  },
]

const profileRow = (
  id: string,
  name: string,
  formValues: Readonly<Record<string, unknown>>,
  enabled = true,
) => ({
  id,
  name,
  kind: 'llm-profile',
  configured: true,
  enabled,
  status: enabled ? { state: 'ok', label: 'Ready' } : { state: 'off' },
  formValues,
})

export const INSTANCES = [
  profileRow('p-oak', 'Oak 30', {
    providerId: 'prov-managed',
    model: 'oak-30-q4_k_m',
    abilities: TEXT_ONLY,
    nodeId: 'hub',
    modelRef: { kind: 'catalog', catalogId: 'oak-30' },
    contextLength: 4096,
  }),
  profileRow('p-local-vision', 'Lynx Vision 12', {
    providerId: 'prov-lmstudio',
    model: 'lynx-vision-12',
    abilities: SEES,
  }),
  profileRow('p-lan-server', 'Birch 14', {
    providerId: 'prov-lmstudio',
    model: 'birch-14-vision',
    abilities: TO_TEST,
  }),
  profileRow('p-cloud-text', 'Wide Horizon', {
    providerId: 'prov-openai',
    model: 'wide-horizon',
    abilities: SEES,
    temperature: 0.2,
  }),
  profileRow(
    'p-mac-on-device',
    'Meridian',
    { providerId: 'prov-demo', model: 'meridian-1', abilities: TEXT_ONLY },
    false,
  ),
]

/** The hub's verdict on every model: the ones at home, and the two online nobody allowed yet. */
function verdictOf(id: string, enabled: boolean, address: string, online: boolean) {
  return {
    model: `ai:${id}`,
    reach: online ? 'hub-cloud' : 'hub-local',
    destination: { providerType: 'openai-compatible', address, fingerprint: `fixture-${id}` },
    onlinePermitted: false,
    blockedBy: enabled ? (online ? 'cloud-not-allowed' : null) : 'profile-disabled',
  }
}

export const POLICY_VIEW = {
  policy: {
    automatic: { chat: ['ai:p-oak', 'ai:p-local-vision'] },
    features: {
      'ai:p-oak': ['home-questions', 'home-changes'],
      'ai:p-local-vision': ['home-questions', 'home-changes'],
      'ai:p-lan-server': ['home-questions'],
    },
    runsPerMinute: 6,
    concurrentPerPerson: 1,
    dailyTokensPerPerson: null,
    maxInputChars: 6000,
    maxOutputChars: 4000,
    maxBatch: 20,
  },
  revision: 'fixture-r1',
  verdict: {
    profiles: [
      verdictOf('p-oak', true, 'http://192.0.2.10:8080/v1', false),
      verdictOf('p-local-vision', true, 'http://192.0.2.40:1234/v1', false),
      verdictOf('p-lan-server', true, 'http://192.0.2.40:1234/v1', false),
      verdictOf('p-cloud-text', true, 'https://cloud.example.com/v1', true),
      verdictOf('p-mac-on-device', false, 'https://demo.example.org/v1', true),
    ],
    servedToPeople: true,
  },
}

/** What a passed test answers, after a beat so that a run can be seen. */
export function testAnswer(i: { ability: string }) {
  const test = { outcome: 'passed', at: NOW, ms: i.ability === 'chat' ? 1800 : 4200, model: 'm' }
  return {
    status: 'done',
    test,
    state: { ability: i.ability, origin: 'tested', on: true, test },
  }
}

const RUNTIME_NODES = [
  {
    nodeId: 'hub',
    reachable: true,
    status: {
      nodeId: 'hub',
      state: 'ready',
      modelId: 'qwen2.5-vl-7b',
      crashesInWindow: 0,
    },
    disk: {
      nodeId: 'hub',
      modelsBytes: 5_400_000_000,
      freeBytes: 120_000_000_000,
    },
  },
  {
    nodeId: 'mac-agent',
    reachable: true,
    status: {
      nodeId: 'mac-agent',
      state: 'downloading',
      modelId: 'llama-3.1-8b-instruct',
      downloadProgress: 0.42,
      crashesInWindow: 0,
    },
    disk: { nodeId: 'mac-agent', modelsBytes: 2_100_000_000 },
    apple: {
      state: 'available',
      osVersion: '26.1',
      contextSize: 4096,
      languages: ['en', 'it'],
      imageInput: false,
    },
  },
  {
    nodeId: 'nas-agent',
    reachable: true,
    status: { nodeId: 'nas-agent', state: 'stopped', crashesInWindow: 0 },
    disk: { nodeId: 'nas-agent', modelsBytes: 0 },
    apple: { state: 'unsupported-platform', platform: 'linux' },
  },
  {
    nodeId: 'garage-agent',
    reachable: false,
    error: 'connect ETIMEDOUT 192.0.2.61:4480',
  },
]

const day = (offset: number): string => new Date(NOW - offset * D).toISOString().slice(0, 10)

const USAGE = [0, 1, 2, 3, 4, 5, 6].flatMap((o) => [
  {
    day: day(o),
    consumer: 'scene-monitor',
    profileId: 'p-local-vision',
    calls: 40 + o * 3,
    okCalls: 40 + o * 3 - (o % 3),
    errorCalls: o % 3,
    inputTokens: 18_000 + o * 900,
    outputTokens: 2_400 + o * 110,
    avgLatencyMs: 1_840 + o * 37,
  },
  {
    day: day(o),
    consumer: 'event-summary',
    profileId: 'p-cloud-text',
    calls: 12 + o,
    okCalls: 12 + o,
    errorCalls: 0,
    inputTokens: 6_200 + o * 300,
    outputTokens: 1_100 + o * 40,
    avgLatencyMs: 920 + o * 11,
  },
])

export default defineFixtures({
  area: 'ai',
  description: 'System → AI: profiles, defaults, runtime nodes and a week of usage.',
  handlers: {
    // The page asks the registry for `llm` before it renders its sections.
    'capabilities.getCapability': (i: { name: string }) => ({
      name: i.name,
      mode: 'collection',
      providers: ['ai'],
      activeProvider: null,
      disabledProviders: [],
    }),
    'addons.listCapabilityProviders': (i: { capName: string }) =>
      i.capName === 'llm' || i.capName === 'integration-instances'
        ? [{ addonId: 'ai', capName: i.capName, isActive: true }]
        : [],
    'integrationInstances.describe': {
      instanceMode: 'multiple',
      kind: 'profile',
      canTest: true,
      mintsId: true,
      kinds: KINDS,
    },
    'integrationInstances.listInstances': INSTANCES,
    'integrationInstances.getInstance': (i: { id: string }) =>
      INSTANCES.find((p) => p.id === i.id) ?? null,
    'mut:integrationInstances.updateInstance': { ok: true },
    'mut:integrationInstances.setInstanceEnabled': { ok: true },
    'mut:integrationInstances.testInstance': {
      success: true,
      status: 'validated',
    },
    'llm.getDefaults': [
      { selector: { purpose: 'text' }, profileId: 'p-cloud-text' },
      { selector: { purpose: 'vision' }, profileId: 'p-local-vision' },
    ],
    // Variants of the models page: `ai-models-*.ts`.
    'aiAssist.getPolicy': POLICY_VIEW,
    'aiAssist.getOwnAccountsOverview': OWN_ACCOUNTS,
    'mut:aiAssist.setOwnAccountsAllowed': null,
    'mut:integrationInstances.createInstance': { id: 'p-new' },
    'mut:integrationInstances.deleteInstance': { ok: true },
    'mut:llm.declareAbility': (i: { ability: string; on: boolean }) => ({
      status: 'saved',
      state: { ability: i.ability, origin: 'server', on: i.on, test: null },
    }),
    'mut:llm.runAbilityTest': testAnswer,
    'mut:aiAssist.setPolicy': { status: 'saved' },
    'aiEngines.listRuntimeNodes': RUNTIME_NODES,
    'llm.getUsage': USAGE,
    'aiEngines.listModelCatalog': MODEL_CATALOG,
    'mut:llm.listModels': {
      ok: true,
      source: 'live',
      models: [
        { id: 'birch-14-vision', label: 'Birch 14', features: { vision: true } },
        { id: 'my-model-7b' },
        {
          id: 'example-reasoner',
          label: 'Example Reasoner',
          defaults: { maxTokens: 2048, reasoningEffort: 'off' },
        },
      ],
    },
    'aiEngines.listNodeModels': [],
    'llm.listProviderCatalog': providerCatalog(),
    'llm.listProviders': PROVIDERS,
    'mut:llm.saveProvider': (i: { name: string }) => ({
      ...PROVIDERS[0],
      name: i.name,
    }),
    'mut:llm.deleteProvider': {
      __error: 'Provider "Example Cloud" is used by 1 profile (Wide Horizon).',
    },
    'mut:llm.testProvider': {
      ok: true,
      models: [{ id: 'birch-14-vision' }],
      source: 'live',
    },
    'integrationInstances.instanceFormSchema': () =>
      formSchemaOf(
        descriptorOf('openai') ??
          (() => {
            throw new Error('no openai descriptor')
          })(),
        PROVIDERS.map((p) => ({
          id: p.id,
          name: p.name,
          kind: p.providerType,
        })),
      ),
    'pipelineAnalytics.listRecentTracks': { items: [], nextCursor: null },
  },
})
