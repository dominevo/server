/**
 * What a model can do for people, and who says so (planning#1665).
 *
 * An ability is never assumed: one with no entry is off, and one only an administrator declared is
 * off until its test passed. The rules live here as pure functions, so the provider that enforces
 * them and a page that draws them read the same ones.
 */
import { z } from 'zod'

/**
 * A word for something a model can do, or may do for people. The list is OPEN where it is stored: a
 * word this build does not know is kept and ignored, so a row written by a newer one still reads.
 * Whoever acts on a word checks it against the ones it knows.
 */
export const AiAbilityWordSchema = z.string().regex(/^[a-z0-9-]{1,40}$/)
export type AiAbilityWord = z.infer<typeof AiAbilityWordSchema>

/** `pictures`: the model can look at pictures. `make-pictures`: it can make and edit them. */
export const AI_ABILITIES = ['chat', 'pictures', 'talk', 'read', 'make-pictures'] as const
export type AiAbility = (typeof AI_ABILITIES)[number]

/** The abilities a language model profile can be said to have, and be tested for. */
export const AI_PROFILE_ABILITIES = ['chat', 'pictures'] as const
export const AiProfileAbilitySchema = z.enum(AI_PROFILE_ABILITIES)
export type AiProfileAbility = z.infer<typeof AiProfileAbilitySchema>

/** Abilities that have an Automatic list and a person's choice. `pictures` has neither. */
export const AI_CHOICE_ABILITIES = ['chat', 'talk', 'read', 'make-pictures'] as const
export type AiChoiceAbility = (typeof AI_CHOICE_ABILITIES)[number]

/**
 * A stored reference to a model, with the addon that serves it: `<addonId>:<instanceId>`. Never
 * shown to a person: an app gets an opaque id.
 */
export const AiModelRefSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}:.{1,200}$/)
export type AiModelRef = z.infer<typeof AiModelRefSchema>

export function modelRefOf(addonId: string, instanceId: string): AiModelRef {
  return `${addonId}:${instanceId}`
}

/** The instance a reference names, when it is one of `addonId`'s; `null` = another addon's. */
export function instanceOfRef(ref: AiModelRef, addonId: string): string | null {
  const prefix = `${addonId}:`
  return ref.startsWith(prefix) ? ref.slice(prefix.length) : null
}

/** Who says the model can: its server, the built-in table, the administrator, or a passed test. */
export const AiAbilityOriginSchema = z.enum(['server', 'table', 'declared', 'tested'])
export type AiAbilityOrigin = z.infer<typeof AiAbilityOriginSchema>

export const AiAbilityTestSchema = z.object({
  outcome: z.enum(['passed', 'failed']),
  at: z.number().int().nonnegative(),
  ms: z.number().int().nonnegative(),
  /** The model the test ran on: another one makes the test stale. */
  model: z.string(),
  /** A code, never the model's words. Without an answer there is no outcome. */
  reason: z.enum(['wrong-answer']).optional(),
})
export type AiAbilityTest = z.infer<typeof AiAbilityTestSchema>

export const AiAbilityStateSchema = z.object({
  ability: AiAbilityWordSchema,
  origin: AiAbilityOriginSchema,
  on: z.boolean(),
  test: AiAbilityTestSchema.nullable(),
})
export type AiAbilityState = z.infer<typeof AiAbilityStateSchema>

/** What the administrator lets a model do for people beside answering. */
export const AI_FEATURE_WORDS = [
  'home-questions',
  'home-changes',
  'pages',
  'memories',
  'documents',
] as const
export type AiFeatureWord = (typeof AI_FEATURE_WORDS)[number]

/** Whether an ability may be used. No entry is off, and a declared one is off whatever is stored. */
export function abilityIsOn(abilities: readonly AiAbilityState[], ability: AiAbilityWord): boolean {
  const state = abilities.find((one) => one.ability === ability)
  return state !== undefined && state.on && state.origin !== 'declared'
}

/** Read from an untyped bag (an instance's form values); anything else than a list is "nothing". */
export function abilitiesOf(value: unknown): readonly AiAbilityState[] {
  const parsed = z.array(AiAbilityStateSchema).safeParse(value)
  return parsed.success ? parsed.data : []
}

/** `abilities` with `state` in the place of the one it replaces. */
export function withAbility(
  abilities: readonly AiAbilityState[],
  state: AiAbilityState,
): AiAbilityState[] {
  const known = abilities.some((one) => one.ability === state.ability)
  return known
    ? abilities.map((one) => (one.ability === state.ability ? state : one))
    : [...abilities, state]
}

/** What a test makes of an ability: a pass proves a declared one, a wrong answer switches any off. */
export function afterTest(state: AiAbilityState, test: AiAbilityTest): AiAbilityState {
  const passed = test.outcome === 'passed'
  const origin = passed && state.origin === 'declared' ? 'tested' : state.origin
  // A pass switches on what waited for it; an ability an administrator switched off stays off.
  const on = passed
    ? state.on || state.origin === 'declared' || state.test?.outcome === 'failed'
    : false
  return { ...state, origin, on, test }
}

/** Another model behind the same profile: what a test proved is only a declaration again. */
export function onAnotherModel(state: AiAbilityState): AiAbilityState {
  return state.origin === 'tested'
    ? { ...state, origin: 'declared', on: false, test: null }
    : { ...state, test: null }
}

export interface AiAbilityKnowledge {
  /** The built-in table says that the model has not the ability, and its own server did not say it has. */
  readonly tableSaysNo: boolean
}

/** Whether an administrator may switch it on without a test. */
export function mayBeSwitchedOn(
  state: AiAbilityState,
  { tableSaysNo }: AiAbilityKnowledge = { tableSaysNo: false },
): boolean {
  if (state.origin === 'declared' || state.test?.outcome === 'failed') return false
  return !tableSaysNo || state.test?.outcome === 'passed'
}
