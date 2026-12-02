/**
 * The provider catalog as the cap serves it, and the per-model defaults a profile starts from.
 *
 * A catalog entry is a provider type (`provider-types.ts`) joined with the descriptor of its wire
 * kind (`kinds/descriptors.ts`): the descriptor says which fields the wire carries, the type says
 * who it is, where it lives and what it is known to offer.
 */
import type {
  ConfigUISchema,
  LlmModelDefaults,
  LlmModelInfo,
  LlmProviderCatalogEntry,
} from '@dominevo/types'
import {
  descriptorOf,
  type HttpConnectionOptions,
  httpConnectionSchema,
  HTTP_ADVANCED_SCHEMA,
} from '../kinds/descriptors.js'
import { type ModelSpec, PROVIDER_TYPES, type ProviderTypeSpec } from './provider-types.js'

/** Where the hub serves an addon's static files (`/api/addon-assets/<addonId>/<path>`). */
const ICON_BASE = '/api/addon-assets/ai/assets/providers'

/** An id that names a model family known to think before it answers. */
const REASONING_ID = /(qwen3|qwq|deepseek-r1|-r1\b|gpt-oss|magistral|inkling|thinking|reasoning)/i

/** The room a local reasoning model needs for the answer once its thinking is switched off. */
const LOCAL_REASONING_MAX_TOKENS = 2048

export function iconUrlOf(spec: ProviderTypeSpec): string {
  return `${ICON_BASE}/${spec.icon}.svg`
}

function defaultsOfSpec(model: ModelSpec): LlmModelDefaults {
  return {
    ...(model.maxTokens !== undefined ? { maxTokens: model.maxTokens } : {}),
    ...(model.contextLength !== undefined ? { contextLength: model.contextLength } : {}),
    ...(model.effort !== undefined ? { reasoningEffort: model.effort } : {}),
    ...(model.vision !== undefined ? { supportsVision: model.vision } : {}),
  }
}

export function modelInfoOfSpec(model: ModelSpec): LlmModelInfo {
  const defaults = defaultsOfSpec(model)
  return {
    id: model.id,
    ...(model.label !== undefined ? { label: model.label } : {}),
    ...(model.contextLength !== undefined ? { contextLength: model.contextLength } : {}),
    features: {
      ...(model.vision !== undefined ? { vision: model.vision } : {}),
      ...(model.tools !== undefined ? { tools: model.tools } : {}),
      ...(model.reasoning !== undefined ? { reasoning: model.reasoning } : {}),
    },
    ...(Object.keys(defaults).length > 0 ? { defaults } : {}),
  }
}

/**
 * What a profile on `modelId` starts from: the catalog's own row when the type knows the model,
 * else - for a server the operator runs - the reasoning heuristic of the id (or of what the server
 * reported, `reportedReasoning`). A model nothing is known about starts from nothing.
 */
export function defaultsForModel(
  spec: ProviderTypeSpec,
  modelId: string,
  reportedReasoning?: boolean | null,
): LlmModelDefaults {
  const known = spec.models.find((m) => m.id === modelId)
  if (known !== undefined) return defaultsOfSpec(known)
  if (!spec.infersReasoning) return {}
  const thinks = reportedReasoning ?? REASONING_ID.test(modelId)
  return thinks ? { reasoningEffort: 'off', maxTokens: LOCAL_REASONING_MAX_TOKENS } : {}
}

/** A live model entry with its starting defaults attached (an entry that already has them keeps them). */
export function withModelDefaults(spec: ProviderTypeSpec, model: LlmModelInfo): LlmModelInfo {
  if (model.defaults !== undefined) return model
  const found = defaultsForModel(spec, model.id, model.features?.reasoning)
  const contextLength =
    model.contextLength !== undefined && found.contextLength === undefined
      ? { contextLength: model.contextLength }
      : {}
  const merged = { ...found, ...contextLength }
  return Object.keys(merged).length > 0 ? { ...model, defaults: merged } : model
}

function connectionOptions(spec: ProviderTypeSpec): HttpConnectionOptions {
  return {
    baseUrlRequired: spec.defaultBaseUrl === undefined,
    baseUrlPlaceholder: spec.defaultBaseUrl ?? 'http://host.lan:8000/v1',
    apiKeyRequired: spec.keyRequired,
  }
}

function connectionSchemaOf(spec: ProviderTypeSpec): ConfigUISchema {
  if (spec.nodeHosted) return requireDescriptor(spec.kind).connectionSchema
  return httpConnectionSchema(connectionOptions(spec))
}

function requireDescriptor(kind: string): NonNullable<ReturnType<typeof descriptorOf>> {
  const descriptor = descriptorOf(kind)
  if (descriptor === null) throw new Error(`provider type names an unknown kind "${kind}"`)
  return descriptor
}

export function catalogEntryOf(spec: ProviderTypeSpec): LlmProviderCatalogEntry {
  const descriptor = requireDescriptor(spec.kind)
  const advancedSchema = spec.nodeHosted ? descriptor.advancedSchema : HTTP_ADVANCED_SCHEMA
  const fallbackModels =
    spec.models.length > 0 ? spec.models.map(modelInfoOfSpec) : [...(descriptor.staticModels ?? [])]
  return {
    type: spec.type,
    label: spec.label,
    iconUrl: iconUrlOf(spec),
    wire: spec.wire,
    kind: spec.kind,
    cloud: spec.cloud,
    ...(spec.defaultBaseUrl !== undefined ? { defaultBaseUrl: spec.defaultBaseUrl } : {}),
    baseUrlEditable: spec.baseUrlEditable,
    keyRequired: spec.keyRequired,
    nodeHosted: spec.nodeHosted,
    connectionSchema: connectionSchemaOf(spec),
    ...(advancedSchema !== undefined ? { advancedSchema } : {}),
    features: { ...descriptor.features, ...spec.features },
    visionEditable: descriptor.visionEditable,
    modelCatalog: descriptor.modelCatalog,
    profileFields: [...descriptor.profileFields],
    ...(descriptor.providerWidgets !== undefined
      ? { providerWidgets: descriptor.providerWidgets }
      : {}),
    fallbackModels,
  }
}

export function providerCatalog(): LlmProviderCatalogEntry[] {
  return PROVIDER_TYPES.map(catalogEntryOf)
}
