/**
 * Which models may answer one request of a conversation (planning#1665), before the walk picks one:
 * the one the person named, the one that looks at pictures, or the Automatic list.
 */
import type { AiAssistDestinationMark, AiAssistLimits, AiModelRef } from '@dominevo/types'
import type { Accepted } from './automatic.js'
import type { ChatPictures } from './chat-body.js'
import {
  CHAT_MAX_INSTRUCTIONS_CHARS,
  CHAT_MAX_TURNS,
  type ChatFailure,
  type ChatRequest,
} from './chat-contract.js'
import { CHAT_IMAGE_LIMITS, picturesModelOf, seesPictures } from './chat-offer.js'
import {
  automaticModelsOf,
  type ChatModel,
  chatModelsOf,
  offeredModelsOf,
  type Served,
} from './served.js'

/** What a run may be answered by, and what the person said yes to. */
export interface Offered<M> {
  readonly members: readonly M[]
  readonly accepted: Accepted
  /** The run carries pictures: the yes it needs for them, beside the one for the text. */
  readonly images: readonly AiAssistDestinationMark[] | null
}

function picturesRefused(pictures: ChatPictures, limits: AiAssistLimits): ChatFailure | null {
  const sizes = [...pictures.values()].map(({ byteLength }) => byteLength)
  const total = sizes.reduce((sum, size) => sum + size, 0)
  if (
    sizes.length > CHAT_IMAGE_LIMITS.maxPerRun ||
    sizes.some((size) => size > CHAT_IMAGE_LIMITS.maxBytes) ||
    total > CHAT_IMAGE_LIMITS.maxTotalBytes
  ) {
    return { status: 'too-long', limits }
  }
  // The type a part declares is the sender's word: what goes to a model is told by its bytes.
  const jpeg = [...pictures.values()].every((b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
  return jpeg ? null : { status: 'images-not-supported' }
}

export function chatMembersFor(
  request: ChatRequest,
  pictures: ChatPictures,
  served: Served,
  current?: AiModelRef,
): Offered<ChatModel> | ChatFailure {
  const models = automaticModelsOf(served)
  const offered = offeredModelsOf(served)
  if (offered.length === 0) return { status: 'unavailable', reason: 'hub-not-configured' }
  const named = offered.find(({ id }) => id === request.model)
  // One of their own that has used up its account is not waited for: the app says why, and for how long.
  const resting = named?.own !== undefined && named.candidate.resting
  if (request.model !== undefined && (named === undefined || resting)) {
    return { status: 'unavailable', reason: 'model-not-available' }
  }
  const [first] = named === undefined ? models : [named]
  if (first === undefined) return { status: 'unavailable', reason: 'hub-not-configured' }
  const { limits } = first
  const tooLong =
    request.turns.length > CHAT_MAX_TURNS ||
    (request.instructions?.length ?? 0) > CHAT_MAX_INSTRUCTIONS_CHARS
  if (tooLong) return { status: 'too-long', limits }
  const accepted: Accepted = {
    reach: request.acceptedReach ?? 'hub-cloud',
    pairs: request.accepted ?? [],
  }
  if (pictures.size === 0) {
    return { members: named === undefined ? models : [named], accepted, images: null }
  }
  // One that was named and cannot look leaves the picture to the one the offer says looks at them.
  // An answer under way stays with the model it began on: its account may rest since, and the offer
  // names another one now, which the person was not asked about.
  // The models of the house only: one of the person's own looks when they picked it, and not for another.
  const house = chatModelsOf(served.models)
  const under = house.find((model) => model.ref === current && seesPictures(model))
  const looking =
    named !== undefined && seesPictures(named) ? named : (under ?? picturesModelOf(house))
  if (looking === null) return { status: 'images-not-supported' }
  return (
    picturesRefused(pictures, limits) ?? {
      members: [looking],
      accepted,
      images: request.acceptedImages ?? [],
    }
  )
}
