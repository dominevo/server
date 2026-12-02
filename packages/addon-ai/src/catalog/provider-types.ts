/**
 * The provider types this addon knows, as data (planning#880): one entry per kind of account or
 * machine an operator can add. The wire is what the client speaks; the models are what the type is
 * known to offer when its endpoint cannot list them, each with the values a new profile on it
 * starts from.
 *
 * The model tables are a FALLBACK and a source of defaults, never a whitelist: an endpoint's own
 * list wins, and a custom model id is always accepted. A model absent here simply starts from the
 * type's own defaults.
 */
import type { LlmModelFeatures, LlmProfile } from '@dominevo/types'

export type ReasoningEffort = NonNullable<LlmProfile['reasoningEffort']>

export interface ModelSpec {
  readonly id: string
  readonly label?: string
  readonly contextLength?: number
  readonly vision?: boolean
  readonly tools?: boolean
  /** Whether the model thinks before it answers. */
  readonly reasoning?: boolean
  /** The effort a new profile starts with; `off` where the wire can switch thinking off. */
  readonly effort?: ReasoningEffort
  /** Room for the answer: a thinking model can spend a small budget on reasoning alone. */
  readonly maxTokens?: number
}

export type ProviderWire = 'openai' | 'anthropic' | 'google' | 'node'

export interface ProviderTypeSpec {
  readonly type: string
  readonly label: string
  /** File name (no extension) under `assets/providers/`. */
  readonly icon: string
  readonly wire: ProviderWire
  /** The profile kind: which client (and descriptor) a profile on this provider uses. */
  readonly kind: string
  readonly cloud: boolean
  readonly defaultBaseUrl?: string
  readonly baseUrlEditable: boolean
  readonly keyRequired: boolean
  readonly nodeHosted: boolean
  /** What an arbitrary model of this type can do until the endpoint or the table says more. */
  readonly features: Pick<LlmModelFeatures, 'vision' | 'tools' | 'streaming'>
  /**
   * A server the operator runs loads whatever model they put on it, so a model's reasoning is read
   * from its id when nothing else says: such a model starts with thinking off.
   */
  readonly infersReasoning: boolean
  readonly models: readonly ModelSpec[]
}

const CLOUD_FEATURES = { vision: true, tools: true, streaming: true } as const
const LOCAL_FEATURES = { vision: false, tools: false, streaming: true } as const

const OPENAI_MODELS: readonly ModelSpec[] = [
  {
    id: 'gpt-5',
    label: 'GPT-5',
    contextLength: 400_000,
    vision: true,
    tools: true,
    reasoning: true,
    effort: 'low',
    maxTokens: 4096,
  },
  {
    id: 'gpt-5-mini',
    label: 'GPT-5 mini',
    contextLength: 400_000,
    vision: true,
    tools: true,
    reasoning: true,
    effort: 'low',
    maxTokens: 4096,
  },
  {
    id: 'gpt-5-nano',
    label: 'GPT-5 nano',
    contextLength: 400_000,
    vision: true,
    tools: true,
    reasoning: true,
    effort: 'low',
    maxTokens: 4096,
  },
  {
    id: 'gpt-4.1',
    label: 'GPT-4.1',
    contextLength: 1_047_576,
    vision: true,
    tools: true,
    reasoning: false,
  },
  {
    id: 'gpt-4.1-mini',
    label: 'GPT-4.1 mini',
    contextLength: 1_047_576,
    vision: true,
    tools: true,
    reasoning: false,
  },
  {
    id: 'gpt-4o',
    label: 'GPT-4o',
    contextLength: 128_000,
    vision: true,
    tools: true,
    reasoning: false,
  },
  {
    id: 'gpt-4o-mini',
    label: 'GPT-4o mini',
    contextLength: 128_000,
    vision: true,
    tools: true,
    reasoning: false,
  },
  {
    id: 'o4-mini',
    label: 'o4-mini',
    contextLength: 200_000,
    vision: true,
    tools: true,
    reasoning: true,
    effort: 'low',
    maxTokens: 4096,
  },
]

const ANTHROPIC_MODELS: readonly ModelSpec[] = [
  {
    id: 'claude-opus-4-1',
    label: 'Claude Opus 4.1',
    contextLength: 200_000,
    vision: true,
    tools: true,
    reasoning: true,
    effort: 'off',
    maxTokens: 4096,
  },
  {
    id: 'claude-sonnet-4-5',
    label: 'Claude Sonnet 4.5',
    contextLength: 200_000,
    vision: true,
    tools: true,
    reasoning: true,
    effort: 'off',
    maxTokens: 4096,
  },
  {
    id: 'claude-haiku-4-5',
    label: 'Claude Haiku 4.5',
    contextLength: 200_000,
    vision: true,
    tools: true,
    reasoning: true,
    effort: 'off',
    maxTokens: 4096,
  },
]

const GOOGLE_MODELS: readonly ModelSpec[] = [
  {
    id: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro',
    contextLength: 1_048_576,
    vision: true,
    tools: true,
    reasoning: true,
    // Pro cannot switch thinking off: the lowest budget is the default.
    effort: 'low',
    maxTokens: 4096,
  },
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    contextLength: 1_048_576,
    vision: true,
    tools: true,
    reasoning: true,
    effort: 'off',
    maxTokens: 4096,
  },
  {
    id: 'gemini-2.5-flash-lite',
    label: 'Gemini 2.5 Flash-Lite',
    contextLength: 1_048_576,
    vision: true,
    tools: true,
    reasoning: true,
    effort: 'off',
    maxTokens: 4096,
  },
  {
    id: 'gemini-2.0-flash',
    label: 'Gemini 2.0 Flash',
    contextLength: 1_048_576,
    vision: true,
    tools: true,
    reasoning: false,
  },
]

const MISTRAL_MODELS: readonly ModelSpec[] = [
  {
    id: 'mistral-large-latest',
    label: 'Mistral Large',
    contextLength: 128_000,
    vision: false,
    tools: true,
    reasoning: false,
  },
  {
    id: 'mistral-medium-latest',
    label: 'Mistral Medium',
    contextLength: 128_000,
    vision: true,
    tools: true,
    reasoning: false,
  },
  {
    id: 'mistral-small-latest',
    label: 'Mistral Small',
    contextLength: 128_000,
    vision: true,
    tools: true,
    reasoning: false,
  },
  {
    id: 'pixtral-large-latest',
    label: 'Pixtral Large',
    contextLength: 128_000,
    vision: true,
    tools: true,
    reasoning: false,
  },
  {
    id: 'magistral-medium-latest',
    label: 'Magistral Medium',
    contextLength: 128_000,
    vision: false,
    tools: true,
    reasoning: true,
    effort: 'low',
    maxTokens: 4096,
  },
]

const XAI_MODELS: readonly ModelSpec[] = [
  {
    id: 'grok-4',
    label: 'Grok 4',
    contextLength: 256_000,
    vision: true,
    tools: true,
    reasoning: true,
    maxTokens: 4096,
  },
  {
    id: 'grok-3',
    label: 'Grok 3',
    contextLength: 131_072,
    vision: false,
    tools: true,
    reasoning: false,
  },
  {
    id: 'grok-3-mini',
    label: 'Grok 3 mini',
    contextLength: 131_072,
    vision: false,
    tools: true,
    reasoning: true,
    effort: 'low',
    maxTokens: 4096,
  },
]

const DEEPSEEK_MODELS: readonly ModelSpec[] = [
  {
    id: 'deepseek-chat',
    label: 'DeepSeek V3',
    contextLength: 128_000,
    vision: false,
    tools: true,
    reasoning: false,
  },
  // Always thinks; the endpoint has no effort switch, so the budget is what keeps the answer whole.
  {
    id: 'deepseek-reasoner',
    label: 'DeepSeek R1',
    contextLength: 128_000,
    vision: false,
    tools: false,
    reasoning: true,
    maxTokens: 8192,
  },
]

const OPENROUTER_MODELS: readonly ModelSpec[] = [
  {
    id: 'openai/gpt-5',
    label: 'OpenAI GPT-5',
    vision: true,
    tools: true,
    reasoning: true,
    effort: 'low',
    maxTokens: 4096,
  },
  {
    id: 'anthropic/claude-sonnet-4.5',
    label: 'Anthropic Claude Sonnet 4.5',
    vision: true,
    tools: true,
    reasoning: true,
    effort: 'off',
    maxTokens: 4096,
  },
  {
    id: 'google/gemini-2.5-flash',
    label: 'Google Gemini 2.5 Flash',
    vision: true,
    tools: true,
    reasoning: true,
    effort: 'off',
    maxTokens: 4096,
  },
  {
    id: 'meta-llama/llama-3.3-70b-instruct',
    label: 'Llama 3.3 70B',
    vision: false,
    tools: true,
    reasoning: false,
  },
  {
    id: 'deepseek/deepseek-r1',
    label: 'DeepSeek R1',
    vision: false,
    tools: false,
    reasoning: true,
    maxTokens: 8192,
  },
]

const GROQ_MODELS: readonly ModelSpec[] = [
  {
    id: 'llama-3.3-70b-versatile',
    label: 'Llama 3.3 70B',
    contextLength: 131_072,
    vision: false,
    tools: true,
    reasoning: false,
  },
  {
    id: 'llama-3.1-8b-instant',
    label: 'Llama 3.1 8B',
    contextLength: 131_072,
    vision: false,
    tools: true,
    reasoning: false,
  },
  {
    id: 'openai/gpt-oss-120b',
    label: 'GPT-OSS 120B',
    contextLength: 131_072,
    vision: false,
    tools: true,
    reasoning: true,
    effort: 'low',
    maxTokens: 4096,
  },
  {
    id: 'openai/gpt-oss-20b',
    label: 'GPT-OSS 20B',
    contextLength: 131_072,
    vision: false,
    tools: true,
    reasoning: true,
    effort: 'low',
    maxTokens: 4096,
  },
  {
    id: 'qwen/qwen3-32b',
    label: 'Qwen3 32B',
    contextLength: 131_072,
    vision: false,
    tools: true,
    reasoning: true,
    effort: 'off',
    maxTokens: 2048,
  },
]

interface HttpTypeInput {
  readonly type: string
  readonly label: string
  readonly icon: string
  readonly wire: Exclude<ProviderWire, 'node'>
  readonly kind: string
  readonly cloud: boolean
  readonly defaultBaseUrl?: string
  readonly baseUrlEditable?: boolean
  readonly keyRequired: boolean
  readonly models?: readonly ModelSpec[]
}

function httpType(input: HttpTypeInput): ProviderTypeSpec {
  return {
    type: input.type,
    label: input.label,
    icon: input.icon,
    wire: input.wire,
    kind: input.kind,
    cloud: input.cloud,
    ...(input.defaultBaseUrl !== undefined ? { defaultBaseUrl: input.defaultBaseUrl } : {}),
    baseUrlEditable: input.baseUrlEditable ?? !input.cloud,
    keyRequired: input.keyRequired,
    nodeHosted: false,
    features: input.cloud ? CLOUD_FEATURES : LOCAL_FEATURES,
    infersReasoning: !input.cloud,
    models: input.models ?? [],
  }
}

export const PROVIDER_TYPES: readonly ProviderTypeSpec[] = [
  httpType({
    type: 'anthropic',
    label: 'Anthropic',
    icon: 'anthropic',
    wire: 'anthropic',
    kind: 'anthropic',
    cloud: true,
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    keyRequired: true,
    models: ANTHROPIC_MODELS,
  }),
  httpType({
    type: 'openai',
    label: 'OpenAI',
    icon: 'openai',
    wire: 'openai',
    kind: 'openai',
    cloud: true,
    defaultBaseUrl: 'https://api.openai.com/v1',
    keyRequired: true,
    models: OPENAI_MODELS,
  }),
  httpType({
    type: 'google',
    label: 'Google Gemini',
    icon: 'google',
    wire: 'google',
    kind: 'google',
    cloud: true,
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    keyRequired: true,
    models: GOOGLE_MODELS,
  }),
  httpType({
    type: 'mistral',
    label: 'Mistral',
    icon: 'mistral',
    wire: 'openai',
    kind: 'openai-compatible',
    cloud: true,
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    keyRequired: true,
    models: MISTRAL_MODELS,
  }),
  httpType({
    type: 'xai',
    label: 'xAI',
    icon: 'xai',
    wire: 'openai',
    kind: 'openai-compatible',
    cloud: true,
    defaultBaseUrl: 'https://api.x.ai/v1',
    keyRequired: true,
    models: XAI_MODELS,
  }),
  httpType({
    type: 'deepseek',
    label: 'DeepSeek',
    icon: 'deepseek',
    wire: 'openai',
    kind: 'openai-compatible',
    cloud: true,
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    keyRequired: true,
    models: DEEPSEEK_MODELS,
  }),
  httpType({
    type: 'openrouter',
    label: 'OpenRouter',
    icon: 'openrouter',
    wire: 'openai',
    kind: 'openai-compatible',
    cloud: true,
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    keyRequired: true,
    models: OPENROUTER_MODELS,
  }),
  httpType({
    type: 'groq',
    label: 'Groq',
    icon: 'groq',
    wire: 'openai',
    kind: 'openai-compatible',
    cloud: true,
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    keyRequired: true,
    models: GROQ_MODELS,
  }),
  httpType({
    type: 'lmstudio',
    label: 'LM Studio',
    icon: 'lmstudio',
    wire: 'openai',
    kind: 'openai-compatible',
    cloud: false,
    defaultBaseUrl: 'http://localhost:1234/v1',
    keyRequired: false,
  }),
  httpType({
    type: 'ollama',
    label: 'Ollama',
    icon: 'ollama',
    wire: 'openai',
    kind: 'openai-compatible',
    cloud: false,
    defaultBaseUrl: 'http://localhost:11434/v1',
    keyRequired: false,
  }),
  httpType({
    type: 'mlx-llamacpp',
    label: 'MLX / llama.cpp server',
    icon: 'local-server',
    wire: 'openai',
    kind: 'openai-compatible',
    cloud: false,
    defaultBaseUrl: 'http://localhost:8080/v1',
    keyRequired: false,
  }),
  httpType({
    type: 'openai-compatible',
    label: 'OpenAI-compatible endpoint',
    icon: 'openai-compatible',
    wire: 'openai',
    kind: 'openai-compatible',
    cloud: false,
    keyRequired: false,
  }),
  {
    type: 'managed-local',
    label: 'Managed local (llama.cpp)',
    icon: 'managed-local',
    wire: 'node',
    kind: 'managed-local',
    cloud: false,
    baseUrlEditable: false,
    keyRequired: false,
    nodeHosted: true,
    features: { vision: false, tools: false, streaming: false },
    infersReasoning: false,
    models: [],
  },
  {
    type: 'apple-foundation',
    label: 'Apple on-device (Foundation Models)',
    icon: 'apple-foundation',
    wire: 'node',
    kind: 'apple-foundation',
    cloud: false,
    baseUrlEditable: false,
    keyRequired: false,
    nodeHosted: true,
    features: { vision: false, tools: false, streaming: false },
    infersReasoning: false,
    models: [],
  },
]

export function providerTypeOf(type: string): ProviderTypeSpec | null {
  return PROVIDER_TYPES.find((t) => t.type === type) ?? null
}
