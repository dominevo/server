/** What the hub is told about a model added by hand, from what its server says of it. Pure. */
import type { LlmListModelsResult, LlmModelInfo } from '@dominevo/types'
import type { HomeAbility, PageAbility } from './model-facts'

/**
 * What a reading says of the typed model.
 *   - `told`: the server knows it and says whether it sees pictures
 *   - `silent`: the server knows it and says nothing more
 *   - `not-listed`: the server answered, and this name is not in its list
 *   - `unlisted-server`: this kind of server has no list to read
 *   - `failed`: no answer, or a refusal; nothing is known
 */
export type Reading =
  | { readonly kind: 'told'; readonly model: LlmModelInfo; readonly sees: boolean }
  | { readonly kind: 'silent'; readonly model: LlmModelInfo }
  | { readonly kind: 'not-listed'; readonly listed: readonly LlmModelInfo[] }
  | { readonly kind: 'unlisted-server' }
  | {
      readonly kind: 'failed'
      readonly why: 'auth' | 'network' | 'invalid'
      readonly message: string
    }

function seesPictures(model: LlmModelInfo): boolean | undefined {
  return model.features?.vision ?? model.defaults?.supportsVision
}

/** `hasOwnList`: the built-in list is this provider's own, so its answer is not a stand-in. */
export function readingOf(
  result: LlmListModelsResult,
  typed: string,
  hasOwnList: boolean,
): Reading {
  if (!result.ok) {
    return result.code === 'unsupported'
      ? { kind: 'unlisted-server' }
      : { kind: 'failed', why: result.code, message: result.message }
  }
  // The built-in list instead of a live one: the service was asked and did not answer.
  if (result.source === 'catalog' && !hasOwnList) {
    return { kind: 'failed', why: 'network', message: '' }
  }
  const model = result.models.find(({ id }) => id === typed.trim())
  if (model === undefined) return { kind: 'not-listed', listed: result.models }
  const sees = seesPictures(model)
  return sees === undefined ? { kind: 'silent', model } : { kind: 'told', model, sees }
}

/** The choices of the dialog: what the administrator says the model can and may do. */
export type Choices = Readonly<Record<PageAbility, boolean>>

export interface AfterCreate {
  /** Said to the hub in order. An ability nobody knows is a declaration, off until its test passes. */
  readonly declare: readonly { readonly ability: 'chat' | 'pictures'; readonly on: boolean }[]
  readonly home: readonly HomeAbility[]
}

/** What the hub knows of the new model, from the record it wrote: the functions it switched on. */
export interface KnownToHub {
  readonly chat: boolean
  readonly pictures: boolean
}

/**
 * What is left to say once the record exists: only the difference. The hub writes a chat nobody
 * vouches for as a declaration already, so ticking it says nothing new.
 */
export function afterCreate(choices: Choices, known: KnownToHub): AfterCreate {
  const picturesDiffer = choices.pictures !== known.pictures
  return {
    declare: [
      ...(known.chat && !choices.chat ? [{ ability: 'chat' as const, on: false }] : []),
      ...(picturesDiffer ? [{ ability: 'pictures' as const, on: choices.pictures }] : []),
    ],
    home: choices['home-questions']
      ? choices['home-changes']
        ? ['home-questions', 'home-changes']
        : ['home-questions']
      : [],
  }
}
