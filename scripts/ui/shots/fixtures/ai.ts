/**
 * System → AI (`/system/ai?tab=providers|profiles|runtimes|usage|test`; providers is
 * the default): four profile
 * instances of four kinds (one disabled, one vision-capable, one on a managed runtime),
 * the two purpose defaults, four runtime nodes (one ready, one downloading on
 * a Mac with Apple on-device, one stopped, one unreachable) and a week of usage
 * rollups. Invented data only.
 */
import { providerCatalog } from '../../../../packages/addon-ai/src/catalog/provider-catalog'
import { formSchemaOf } from '../../../../packages/addon-ai/src/instances'
import { descriptorOf } from '../../../../packages/addon-ai/src/kinds/descriptors'
import { defineFixtures } from './_define'
import { D, NOW } from './_time'

const TEXT_ONLY = [{ ability: 'chat', origin: 'table', on: true, test: null }]
const SEES = [...TEXT_ONLY, { ability: 'pictures', origin: 'table', on: true, test: null }]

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

/** Invented providers: two accounts and two local machines. */
const PROVIDERS = [
  {
    id: 'prov-anthropic',
    addonId: 'ai',
    providerType: 'anthropic',
    name: 'Claude (work)',
    providerConfig: {},
    hasKey: true,
    online: true,
    usesYourData: false,
    quota: null,
    quotaState: null,
  },
  {
    id: 'prov-openai',
    addonId: 'ai',
    providerType: 'openai',
    name: 'OpenAI',
    // Two stored header values: the wire carries only that they are set.
    providerConfig: {
      extraHeaders: [
        { name: 'X-Gateway-Key', value: '__redacted__' },
        { name: 'X-Team', value: '__redacted__' },
      ],
    },
    hasKey: true,
    online: true,
    usesYourData: false,
    quota: null,
    quotaState: null,
  },
  {
    id: 'prov-lmstudio',
    addonId: 'ai',
    providerType: 'lmstudio',
    name: 'LM Studio on the NAS',
    providerConfig: { baseUrl: 'http://192.0.2.40:1234/v1' },
    hasKey: false,
    online: true,
    usesYourData: false,
    quota: null,
    quotaState: null,
  },
  {
    id: 'prov-managed',
    addonId: 'ai',
    providerType: 'managed-local',
    name: 'Hub llama.cpp',
    providerConfig: { nodeId: 'hub' },
    hasKey: false,
    online: false,
    usesYourData: false,
    quota: null,
    quotaState: null,
  },
]

const INSTANCES = [
  {
    id: 'p-local-vision',
    name: 'Local vision',
    kind: 'llm-profile',
    configured: true,
    enabled: true,
    status: { state: 'ok', label: 'Ready' },
    formValues: {
      providerId: 'prov-managed',
      model: 'qwen2.5-vl-7b-instruct-q4_k_m',
      abilities: SEES,
      nodeId: 'hub',
      modelRef: { kind: 'catalog', catalogId: 'qwen2.5-vl-7b' },
      contextLength: 4096,
    },
  },
  {
    id: 'p-cloud-text',
    name: 'Cloud text',
    kind: 'llm-profile',
    configured: true,
    enabled: true,
    status: { state: 'ok', label: 'Reachable' },
    formValues: {
      providerId: 'prov-openai',
      model: 'example-chat-large',
      abilities: TEXT_ONLY,
      temperature: 0.2,
    },
  },
  {
    id: 'p-lan-server',
    name: 'LAN inference server',
    kind: 'llm-profile',
    configured: true,
    enabled: false,
    status: { state: 'off' },
    formValues: {
      providerId: 'prov-lmstudio',
      model: 'llama-3.1-8b-instruct',
      abilities: TEXT_ONLY,
    },
  },
  {
    id: 'p-mac-on-device',
    name: 'Mac on-device',
    kind: 'llm-profile',
    configured: true,
    enabled: true,
    status: { state: 'ok', label: 'Available' },
    formValues: {
      providerId: 'prov-anthropic',
      model: 'claude-sonnet-4-5',
      abilities: SEES,
    },
  },
]

interface AppsDestinationFixture {
  readonly providerType: string
  readonly address: string | null
  readonly fingerprint: string
}

interface AppsVerdictFixture {
  readonly reach: 'hub-local' | 'hub-cloud'
  readonly destination: AppsDestinationFixture | null
  readonly blockedBy: 'profile-disabled' | 'cloud-not-allowed' | null
}

/** An `aiAssist.getPolicy` answer: the first model for apps, the hub's verdict on it, the limits. */
export function appsPolicyView(profileId: string | null, verdict: AppsVerdictFixture | null) {
  const model = `ai:${profileId ?? ''}`
  return {
    policy: {
      automatic: { chat: profileId === null ? [] : [model] },
      features: profileId === null ? {} : { [model]: ['home-questions', 'home-changes'] },
      runsPerMinute: 6,
      concurrentPerPerson: 1,
      dailyTokensPerPerson: null,
      maxInputChars: 6000,
      maxOutputChars: 4000,
      maxBatch: 20,
    },
    verdict: {
      profiles:
        verdict === null
          ? []
          : [
              {
                model,
                ...verdict,
                onlinePermitted: verdict.reach === 'hub-cloud' && verdict.blockedBy === null,
              },
            ],
      servedToPeople: verdict !== null && verdict.blockedBy === null,
    },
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
    // The model people's apps are served with: none chosen (variants: `ai-apps-*.ts`).
    'aiAssist.getPolicy': appsPolicyView(null, null),
    'mut:aiAssist.setPolicy': { status: 'saved' },
    'llm.listRuntimeNodes': RUNTIME_NODES,
    'llm.getUsage': USAGE,
    'llm.listModelCatalog': [
      {
        id: 'qwen2.5-vl-7b',
        label: 'Qwen2.5-VL 7B Instruct',
        family: 'qwen',
        purpose: 'vision',
        url: 'https://example.com/qwen2.5-vl-7b.gguf',
        sha256: '0'.repeat(64),
        sizeBytes: 4_680_000_000,
        quantization: 'Q4_K_M',
        minRamBytes: 8_000_000_000,
        contextSizeDefault: 4096,
      },
    ],
    'mut:llm.listModels': {
      ok: true,
      source: 'live',
      models: [
        {
          id: 'example-chat-large',
          label: 'Example Chat Large',
          features: { vision: true },
        },
        { id: 'example-chat-small', label: 'Example Chat Small' },
        {
          id: 'example-reasoner',
          label: 'Example Reasoner',
          defaults: { maxTokens: 2048, reasoningEffort: 'off' },
        },
      ],
    },
    'llm.listNodeModels': [],
    'llm.listProviderCatalog': providerCatalog(),
    'llm.listProviders': PROVIDERS,
    'mut:llm.saveProvider': (i: { name: string }) => ({
      ...PROVIDERS[0],
      name: i.name,
    }),
    'mut:llm.deleteProvider': {
      __error: 'Provider "OpenAI" is used by 1 profile (Cloud text).',
    },
    'mut:llm.testProvider': {
      ok: true,
      models: [{ id: 'example-chat-large' }],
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
