/**
 * Which models of an account a person is shown (planning#1699): those that hold a conversation, the
 * ones the hub knows first, and no more than a person can read through.
 */
import { AI_OWN_MAX_MODELS, type AiOwnFoundModel, type LlmModelInfo } from '@dominevo/types'
import { modelIdOf, modelLabelOf } from '../assist/model-ids.js'
import { defaultsForModel } from '../catalog/provider-catalog.js'
import type { ModelSpec } from '../catalog/provider-types.js'
import type { StoredOwnModel } from './own-schema.js'
import { ownModelRefOf } from './own-ids.js'
import type { OwnService } from './services.js'

/** A service lists all it has; these do not answer a question. */
const NO_CONVERSATION =
  /embed|whisper|\btts\b|-tts|audio|realtime|transcri|speech|voxtral|moderation|guard|dall-?e|imagen?\b|-image|image-|sora|veo|lyria|rerank|\bocr\b|-ocr|davinci|babbage|instruct-0914|computer-use|robotics|deep-research|\baqa\b/i

/** Longer than any model is named, and what a stored name has room for. */
const MAX_MODEL_CHARS = 150

/** How many of an account's models are ticked for a person who ticks none themselves. */
const SUGGESTED = 3

/** The entry of the hub's own table: by its name, or by its name with a date after it. */
function knownAs(service: OwnService, model: string): ModelSpec | undefined {
  return service.type.models.find(
    ({ id }) =>
      id === model || (model.startsWith(`${id}-`) && /^\d{4,8}$/.test(model.slice(id.length + 1))),
  )
}

export interface FoundModels {
  /** What is kept with the account. */
  readonly models: readonly StoredOwnModel[]
  readonly suggested: ReadonlySet<string>
}

/** `keep`: ticked ones, which stay in the list as long as the service has them. */
export function foundModelsOf(
  service: OwnService,
  listed: readonly LlmModelInfo[],
  keep: ReadonlySet<string> = new Set(),
): FoundModels {
  const seen = new Set<string>()
  const talking = listed.filter(({ id }) => {
    const usable = id !== '' && id.length <= MAX_MODEL_CHARS && !NO_CONVERSATION.test(id)
    if (!usable || seen.has(id)) return false
    seen.add(id)
    return true
  })
  const order = (model: string): number => {
    const known = knownAs(service, model)
    return known === undefined ? service.type.models.length : service.type.models.indexOf(known)
  }
  const sorted = talking
    .map((info) => ({ info, at: order(info.id) }))
    .sort((a, b) => a.at - b.at)
    .map(({ info }) => info)
  const kept = sorted.filter(({ id }) => keep.has(id))
  const others = sorted.filter(({ id }) => !keep.has(id))
  const chosen = new Set([...kept, ...others].slice(0, AI_OWN_MAX_MODELS).map(({ id }) => id))
  const models = sorted
    .filter(({ id }) => chosen.has(id))
    .map((info): StoredOwnModel => {
      const known = knownAs(service, info.id)
      const { type: spec } = service
      const model = known?.id ?? info.id
      const sees = defaultsForModel(spec, model).supportsVision
      return {
        model: info.id,
        label: modelLabelOf(known?.label ?? info.label ?? info.id, service.name),
        images: info.features?.vision ?? sees ?? false,
      }
    })
  const wellKnown = models.filter(({ model }) => knownAs(service, model) !== undefined)
  const suggested = (wellKnown.length > 0 ? wellKnown : models).slice(
    0,
    wellKnown.length > 0 ? SUGGESTED : 1,
  )
  return { models, suggested: new Set(suggested.map(({ model }) => model)) }
}

/** As the person is shown them, by the ids they will have in the chat. */
export function toldModelsOf(
  { models, suggested }: FoundModels,
  accountId: string,
  salt: string,
): AiOwnFoundModel[] {
  return models.map(({ model, label, images }) => ({
    id: modelIdOf(ownModelRefOf(accountId, model), salt),
    label,
    images,
    suggested: suggested.has(model),
  }))
}
