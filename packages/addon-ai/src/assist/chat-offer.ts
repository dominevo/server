/**
 * What the hub says about conversations before one is sent (planning#1563), and the destination a
 * person agrees to. Pure: computed from what is served now, never stored.
 */
import { createHmac } from 'node:crypto'
import {
  AI_ABILITIES,
  type AiAssistChat,
  type AiAssistChatDestination,
  type AiAssistChatImageLimits,
  type AiAssistChatModel,
  type AiAssistDestination,
  type AiAssistPolicy,
  type AiAssistReach,
  abilityIsOn,
  type LlmProfile,
} from '@dominevo/types'
import { providerTypeOf } from '../catalog/provider-types.js'
import { CHAT_MAX_TURNS } from './chat-contract.js'
import { destinationsOf } from './automatic.js'
import {
  automaticModelsOf,
  type ChatModel,
  chatModelsOf,
  offeredModelsOf,
  type Served,
} from './served.js'

/**
 * Whether the hub itself holds this model's stream. A model on a node is asked through one
 * capability call: it answers whole and takes one prompt, so its turns could only travel flattened
 * together. A chat is not offered on it, rather than offered as something else.
 */
export function streamsFromHub(profile: LlmProfile): boolean {
  return profile.kind !== 'managed-local' && profile.kind !== 'apple-foundation'
}

/**
 * Where a chat goes, as a person is told it; `null` = the hub cannot name it. The id is derived
 * from the administrator's fingerprint under the hub's own key, so it moves whenever that does and
 * is not that: what a person holds cannot be echoed as an administrator's permission.
 */
export function chatDestinationOf(
  destination: AiAssistDestination | null,
  reach: AiAssistReach,
  salt: string,
): AiAssistChatDestination | null {
  const spec = destination === null ? null : providerTypeOf(destination.providerType)
  if (destination === null || spec === null) return null
  return {
    reach,
    destinationId: createHmac('sha256', salt)
      .update(`chat-destination:${destination.fingerprint}`)
      .digest('hex')
      .slice(0, 32),
    provider: spec.label,
  }
}

/** What one request may carry. The app shrinks a picture to fit before it sends it. */
export const CHAT_IMAGE_LIMITS = {
  maxPerRun: 4,
  maxBytes: 2 * 1024 * 1024,
  maxTotalBytes: 8 * 1024 * 1024,
  mimeTypes: ['image/jpeg'],
} as const

const imageLimits = (): AiAssistChatImageLimits => ({
  ...CHAT_IMAGE_LIMITS,
  mimeTypes: [...CHAT_IMAGE_LIMITS.mimeTypes],
})

/** Whether a model may be shown a picture. */
export function seesPictures({ profile }: Pick<ChatModel, 'profile'>): boolean {
  return abilityIsOn(profile.abilities, 'pictures')
}

/**
 * The model that looks at pictures when the person picked none that can: the first with room.
 * `models` are the house's: an account of the person's own looks only when they picked its model.
 */
export function picturesModelOf(models: readonly ChatModel[]): ChatModel | null {
  const seeing = models.filter(seesPictures)
  return seeing.find(({ candidate }) => !candidate.resting) ?? seeing[0] ?? null
}

export type ChatOfferInput = Pick<Served, 'models' | 'own'> & {
  readonly policy: Pick<AiAssistPolicy, 'maxInputChars' | 'maxOutputChars'>
}

function offeredModelOf(model: ChatModel): AiAssistChatModel {
  const { reach, destinationId, provider, usesYourData, owner } = model.candidate
  const words = [...model.features]
  return {
    reach,
    destinationId,
    provider,
    usesYourData,
    owner,
    id: model.id,
    label: model.label,
    images: seesPictures(model) ? imageLimits() : null,
    abilities: AI_ABILITIES.filter((ability) => abilityIsOn(model.profile.abilities, ability)),
    features: words,
    contextTokens: model.contextTokens,
  }
}

/** `null` = no model can hold a conversation. */
export function chatOfferOf({ policy, ...served }: ChatOfferInput): AiAssistChat | null {
  const offered = offeredModelsOf(served)
  if (offered.length === 0) return null
  const pictures = picturesModelOf(chatModelsOf(served.models))
  return {
    maxTurns: CHAT_MAX_TURNS,
    maxTotalChars: policy.maxInputChars,
    maxOutputChars: policy.maxOutputChars,
    text: destinationsOf(automaticModelsOf(served)),
    images:
      pictures === null ? null : { ...pictures.candidate, label: pictures.label, ...imageLimits() },
    ...(pictures === null ? { imagesUnavailable: 'no-vision-model' } : {}),
    models: offered.map(offeredModelOf),
    tools: [],
  }
}
