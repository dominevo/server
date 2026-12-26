/**
 * What the hub says about conversations before one is sent (planning#1563), and the destination a
 * person agrees to. Pure: computed from what is served now, never stored.
 */
import { createHmac } from 'node:crypto'
import type {
  AiAssistChat,
  AiAssistChatDestination,
  AiAssistDestination,
  AiAssistReach,
  LlmProfile,
} from '@dominevo/types'
import { providerTypeOf } from '../catalog/provider-types.js'
import { CHAT_MAX_TURNS } from './chat-contract.js'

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

export interface ChatOfferInput {
  readonly destination: AiAssistChatDestination
  readonly maxInputChars: number
  readonly maxOutputChars: number
  /** Whether any profile of this hub sees pictures. */
  readonly seesPictures: boolean
}

export function chatOfferOf(input: ChatOfferInput): AiAssistChat {
  return {
    maxTurns: CHAT_MAX_TURNS,
    maxTotalChars: input.maxInputChars,
    maxOutputChars: input.maxOutputChars,
    text: input.destination,
    // Text only for now. A reason is given only while it is true: a hub with a model that sees
    // gives none, because neither reason of the contract says "not built yet".
    images: null,
    ...(input.seesPictures ? {} : { imagesUnavailable: 'no-vision-model' }),
    tools: [],
  }
}
