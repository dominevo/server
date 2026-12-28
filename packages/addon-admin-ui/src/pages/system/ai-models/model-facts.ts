/**
 * What the AI models page knows of one model, and what follows from it. Pure.
 *
 * A model is an `llm` profile (an `integration-instances` record), the provider it runs on, and
 * the hub's verdict on it (`aiAssist.getPolicy`). Each comes from its own read, so each may be
 * missing: a fact that was not read is `null` or `unknown`, never "no" (D315).
 */
import type {
  AiAbilityState,
  AiAssistPolicyView,
  AiAssistProfileVerdict,
  AiModelRef,
  LlmProvider,
  LlmProviderCatalogEntry,
} from '@dominevo/types'
import { abilitiesOf, modelRefOf } from '@dominevo/types'
import type { InstanceRow } from '../../../components/instances/instances-model'

/**
 * What a person can be given here. The first two are abilities of the model; the last two are
 * permissions the administrator gives it, and only the hub's assistant uses them.
 */
export const MODEL_ABILITIES = ['chat', 'pictures'] as const
export const HOME_ABILITIES = ['home-questions', 'home-changes'] as const
export const PAGE_ABILITIES = [...MODEL_ABILITIES, ...HOME_ABILITIES] as const
export type ModelAbility = (typeof MODEL_ABILITIES)[number]
export type HomeAbility = (typeof HOME_ABILITIES)[number]
export type PageAbility = (typeof PAGE_ABILITIES)[number]

export function isHomeAbility(ability: PageAbility): ability is HomeAbility {
  return HOME_ABILITIES.some((home) => home === ability)
}

/**
 * `untested`: declared, waiting for its test. `failed`: its last test went wrong. `absent`: nobody
 * says the model can. `unknown`: the permissions were not read.
 */
export type Standing = 'on' | 'off' | 'untested' | 'failed' | 'absent' | 'unknown'

/** What a model costs, as far as the page can say. `null` = it is at home, or not known. */
export type AccountCost = 'paid' | 'free-only' | null

export interface AiModel {
  readonly ref: AiModelRef
  readonly row: InstanceRow
  readonly name: string
  /** The id its server knows it by; '' = none chosen. */
  readonly modelId: string
  readonly enabled: boolean
  readonly provider: LlmProvider | undefined
  /** Where the hub says it sends the text; `null` = no verdict on it: neither at home nor paid. */
  readonly online: boolean | null
  readonly cost: AccountCost
  /** The provider's name; '' = not known. */
  readonly where: string
  readonly abilities: readonly AiAbilityState[]
  /** What it may do in the home; `null` = not read. */
  readonly features: readonly string[] | null
  readonly verdict: AiAssistProfileVerdict | undefined
  /** The machine it runs on says whether it sees pictures: there is nothing to declare or test. */
  readonly nodeSaysPictures: boolean
}

export interface ModelSources {
  readonly rows: readonly InstanceRow[]
  /** The form values of a record, by `modelRefOf`. */
  readonly values: ReadonlyMap<AiModelRef, Readonly<Record<string, unknown>>>
  readonly providers: readonly LlmProvider[] | undefined
  readonly catalog: readonly LlmProviderCatalogEntry[] | undefined
  /** `undefined` = the hub's policy was not read, or this hub has none. */
  readonly policy: AiAssistPolicyView | undefined
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * The hub's verdict on this model, and nothing else. A provider is `online` when ANY model of it is
 * forwarded, so it says nothing of one of them.
 */
function onlineOf(verdict: AiAssistProfileVerdict | undefined): boolean | null {
  if (verdict === undefined || verdict.reach === null) return null
  return verdict.reach === 'hub-cloud'
}

export function costOf(provider: LlmProvider | undefined, online: boolean | null): AccountCost {
  if (online !== true || provider === undefined) return null
  return provider.quota?.freeOnly === true ? 'free-only' : 'paid'
}

export function modelsOf(sources: ModelSources): readonly AiModel[] {
  const { rows, values, providers, catalog, policy } = sources
  return rows.map((row) => {
    const ref = modelRefOf(row.addonId, row.id)
    const form = values.get(ref) ?? {}
    const provider = providers?.find(({ id }) => id === form['providerId'])
    const verdict = policy?.verdict.profiles.find(({ model }) => model === ref)
    const online = onlineOf(verdict)
    const entry = catalog?.find(({ type }) => type === provider?.providerType)
    return {
      ref,
      row,
      name: row.name,
      modelId: textOf(form['model']),
      enabled: row.enabled,
      provider,
      online,
      cost: costOf(provider, online),
      where: provider?.name ?? '',
      abilities: abilitiesOf(form['abilities']),
      features: policy === undefined ? null : (policy.policy.features[ref] ?? []),
      verdict,
      nodeSaysPictures: entry?.visionEditable === false,
    }
  })
}

function stateOf(model: AiModel, ability: ModelAbility): AiAbilityState | undefined {
  return model.abilities.find((state) => state.ability === ability)
}

export function standingOf(model: AiModel, ability: PageAbility): Standing {
  if (isHomeAbility(ability)) {
    if (stateOf(model, 'chat') === undefined) return 'absent'
    if (model.features === null) return 'unknown'
    return model.features.includes(ability) ? 'on' : 'off'
  }
  const state = stateOf(model, ability)
  if (state === undefined) return 'absent'
  if (state.test?.outcome === 'failed') return 'failed'
  if (state.origin === 'declared') return 'untested'
  return state.on ? 'on' : 'off'
}

/** Whether a filter on the ability shows the model: it has it, whatever its state. */
export function has(model: AiModel, ability: PageAbility): boolean {
  const standing = standingOf(model, ability)
  return standing !== 'absent' && standing !== 'unknown'
}

export function abilitiesThat(model: AiModel, standing: Standing): readonly PageAbility[] {
  return PAGE_ABILITIES.filter((ability) => standingOf(model, ability) === standing)
}

/** The hub's list for conversations, in order. Home and pictures follow it. */
export function chatListOf(policy: AiAssistPolicyView): readonly AiModelRef[] {
  return policy.policy.automatic['chat'] ?? []
}

/** The models of the chat list that have the ability on, in the order the hub asks them. */
export function askedFor(
  ability: PageAbility,
  chat: readonly AiModelRef[],
  models: readonly AiModel[],
): readonly AiModel[] {
  return chat.flatMap((ref) => {
    const model = models.find((one) => one.ref === ref)
    return model !== undefined && standingOf(model, ability) === 'on' ? [model] : []
  })
}

export type Place =
  | { readonly kind: 'at'; readonly position: number }
  | { readonly kind: 'out' | 'off' | 'untested' | 'failed' }

/** Where Automatic asks a model for the ability; `out` = it can, and is not in the list. */
export function placeOf(
  model: AiModel,
  ability: PageAbility,
  chat: readonly AiModelRef[],
  models: readonly AiModel[],
): Place {
  const standing = standingOf(model, ability)
  if (standing === 'untested' || standing === 'failed' || standing === 'off') {
    return { kind: standing }
  }
  const at = askedFor(ability, chat, models).findIndex(({ ref }) => ref === model.ref)
  return at < 0 ? { kind: 'out' } : { kind: 'at', position: at + 1 }
}

/** `reach-unknown`: no verdict on it yet, so nobody can say whether its text leaves the house. */
export type Obstacle =
  | 'secret-unavailable'
  | 'quota-not-declared'
  | 'address-unknown'
  | 'reach-unknown'

/** The address an online model sends to, for the screen; `null` = at home, or none to show. */
export function onlineAddressOf({ verdict }: AiModel): string | null {
  return verdict?.reach === 'hub-cloud' ? (verdict.destination?.address ?? null) : null
}

/** Why the hub would not take the model in the chat list, whatever the administrator chooses. */
export function obstacleOf(model: AiModel): Obstacle | null {
  const blockedBy = model.verdict?.blockedBy
  if (blockedBy === 'secret-unavailable' || blockedBy === 'quota-not-declared') return blockedBy
  const reach = model.verdict?.reach ?? null
  if (reach === null) return 'reach-unknown'
  return reach === 'hub-cloud' && onlineAddressOf(model) === null ? 'address-unknown' : null
}
