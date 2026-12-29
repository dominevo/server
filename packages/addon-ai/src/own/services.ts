/**
 * The services a person may link an account of their own with (planning#1699, D1320): a closed list,
 * each at one fixed address. Nothing a person sends names an address, a header or a proxy, and the
 * two links are the hub's own words, never a service's answer.
 */
import type { AiOwnService } from '@dominevo/types'
import { type ProviderTypeSpec, providerTypeOf } from '../catalog/provider-types.js'

export interface OwnServiceSpec {
  /** The provider type it is, which says the wire and the models that are known. */
  readonly service: string
  /** What the person calls it. */
  readonly name: string
  readonly company: string
  /** Where a key is made. */
  readonly keysUrl: string
  /** Where the limit of the account is raised. */
  readonly limitsUrl: string
  /** Asked with the key before the models, where the list of models answers without one. */
  readonly keyPath?: string
}

export const OWN_SERVICES: readonly OwnServiceSpec[] = [
  {
    service: 'anthropic',
    name: 'Claude',
    company: 'Anthropic',
    keysUrl: 'https://platform.claude.com/keys/api-keys',
    limitsUrl: 'https://platform.claude.com/spending/spend-limits',
  },
  {
    service: 'openai',
    name: 'OpenAI',
    company: 'OpenAI',
    keysUrl: 'https://platform.openai.com/settings/organization/api-keys',
    limitsUrl: 'https://platform.openai.com/settings/organization/limits',
  },
  {
    service: 'google',
    name: 'Gemini',
    company: 'Google',
    keysUrl: 'https://aistudio.google.com/apikey',
    limitsUrl: 'https://aistudio.google.com/billing',
  },
  {
    service: 'mistral',
    name: 'Mistral',
    company: 'Mistral AI',
    keysUrl: 'https://console.mistral.ai/api-keys',
    limitsUrl: 'https://admin.mistral.ai/plateforme/limits',
  },
  {
    service: 'xai',
    name: 'Grok',
    company: 'xAI',
    keysUrl: 'https://console.x.ai/team/default/api-keys',
    limitsUrl: 'https://console.x.ai/team/default/billing',
  },
  {
    service: 'deepseek',
    name: 'DeepSeek',
    company: 'DeepSeek',
    keysUrl: 'https://platform.deepseek.com/api_keys',
    limitsUrl: 'https://platform.deepseek.com/top_up',
  },
  {
    service: 'openrouter',
    name: 'OpenRouter',
    company: 'OpenRouter',
    keysUrl: 'https://openrouter.ai/settings/keys',
    limitsUrl: 'https://openrouter.ai/settings/credits',
    keyPath: '/key',
  },
  {
    service: 'groq',
    name: 'Groq',
    company: 'Groq',
    keysUrl: 'https://console.groq.com/keys',
    limitsUrl: 'https://console.groq.com/settings/limits',
  },
]

/** One service, with the wire it speaks and the one address it is at. */
export interface OwnService extends OwnServiceSpec {
  readonly type: ProviderTypeSpec
  readonly baseUrl: string
}

/** `null` = not on the list, whatever it is called. */
export function ownServiceOf(service: string): OwnService | null {
  const spec = OWN_SERVICES.find((one) => one.service === service)
  const type = spec === undefined ? null : providerTypeOf(spec.service)
  if (spec === undefined || type?.defaultBaseUrl === undefined) return null
  return { ...spec, type, baseUrl: type.defaultBaseUrl }
}

/** As a person is told of it. */
export function toldOf({ service, name, company, keysUrl }: OwnServiceSpec): AiOwnService {
  return { service, name, company, keysUrl }
}
