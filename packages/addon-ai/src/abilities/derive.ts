/**
 * What a saved profile can do (planning#1665): what its server or the built-in table says of its
 * model, over what was known before. Nothing an administrator typed decides here: they declare an
 * ability on its own (`llm.declareAbility`), and a test proves it.
 */
import {
  type AiAbility,
  type AiAbilityOrigin,
  type AiAbilityState,
  type LlmProfile,
  onAnotherModel,
  withAbility,
} from '@dominevo/types'

/** Somebody who knows the model says whether it looks at pictures. */
export interface PicturesFact {
  readonly origin: Extract<AiAbilityOrigin, 'server' | 'table'>
  readonly sees: boolean
}

export interface AbilitiesInput {
  /** The profile as it stood; `null` = a new one. */
  readonly before: Pick<LlmProfile, 'model' | 'providerId' | 'abilities'> | null
  readonly model: string
  readonly providerId: string | undefined
  /** `null` = nobody knows. */
  readonly pictures: PicturesFact | null
  /** Who knows the model, and so that it answers; `null` = nobody: its chat waits for a test. */
  readonly answers: PicturesFact['origin'] | null
}

const fresh = (ability: AiAbility, origin: AiAbilityOrigin): AiAbilityState => ({
  ability,
  origin,
  on: true,
  test: null,
})

/** The states known before, as they stand for the model of now. */
function carriedOver({ before, model, providerId }: AbilitiesInput): AiAbilityState[] {
  if (before === null) return []
  if (before.model === model && before.providerId === providerId) return [...before.abilities]
  return before.abilities.flatMap((state) => {
    const kept = onAnotherModel(state)
    // What a table or a server said was about the other model. A declaration is the administrator's.
    return kept.origin === 'declared' ? [kept] : []
  })
}

/** `states` once somebody who knows the model says it can: over nothing, or over a declaration. */
function vouched(
  states: AiAbilityState[],
  ability: AiAbility,
  origin: PicturesFact['origin'],
): AiAbilityState[] {
  const known = states.find((state) => state.ability === ability)
  const decided =
    known !== undefined && (known.origin !== 'declared' || known.test?.outcome === 'failed')
  return decided ? states : withAbility(states, fresh(ability, origin))
}

const WAITING_CHAT: AiAbilityState = { ability: 'chat', origin: 'declared', on: false, test: null }

export function abilitiesForSave(input: AbilitiesInput): AiAbilityState[] {
  const carried = carriedOver(input)
  const { answers, pictures } = input
  const withChat = carried.some(({ ability }) => ability === 'chat')
    ? carried
    : [WAITING_CHAT, ...carried]
  const answering = answers === null ? withChat : vouched(withChat, 'chat', answers)
  return pictures === null || !pictures.sees
    ? answering
    : vouched(answering, 'pictures', pictures.origin)
}
