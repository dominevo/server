/**
 * What a save of the hub's assistant policy writes. Pure.
 *
 * The hub replaces the policy whole, so everything the page does not edit goes back exactly as it
 * was read. Every ONLINE model of a list travels with the destination the administrator was shown,
 * fingerprint included: the hub refuses the save when it goes somewhere else by then, so nobody
 * allows a destination they did not see.
 */
import type {
  AiAssistDestination,
  AiAssistPolicyView,
  AiAssistPolicyWrite,
  AiModelRef,
} from '@dominevo/types'
import { HOME_ABILITIES } from './model-facts'
import type { HomeAbility } from './model-facts'

export interface PolicyPatch {
  readonly chat?: readonly AiModelRef[]
  /** `null` = no limit. */
  readonly dailyTokensPerPerson?: number | null
  /** The home permissions of the models named, whole. */
  readonly home?: Readonly<Record<AiModelRef, readonly HomeAbility[]>>
  /** The online models whose address is on screen as this is saved: saving is the yes to it. */
  readonly shown?: readonly AiModelRef[]
}

export const APPS_POLICY_KEY = ['aiAssist', 'getPolicy'] as const

/** The words of a model with its home permissions replaced; a word this page does not know stays. */
function withHome(words: readonly string[], home: readonly HomeAbility[]): string[] {
  return [...words.filter((word) => !HOME_ABILITIES.some((known) => known === word)), ...home]
}

function featuresAfter(
  features: Readonly<Record<AiModelRef, readonly string[]>>,
  home: PolicyPatch['home'] = {},
): Record<AiModelRef, string[]> {
  const kept = Object.entries(features).map(([ref, words]): [AiModelRef, string[]] => [
    ref,
    [...words],
  ])
  const edited = Object.entries(home).map(([ref, words]): [AiModelRef, string[]] => [
    ref,
    withHome(features[ref] ?? [], words),
  ])
  return Object.fromEntries([...kept, ...edited])
}

function shownDestinations(
  view: AiAssistPolicyView,
  listed: ReadonlySet<AiModelRef>,
  shown: readonly AiModelRef[],
): Record<AiModelRef, AiAssistDestination> {
  return Object.fromEntries(
    view.verdict.profiles.flatMap(({ model, reach, destination, onlinePermitted }) =>
      reach === 'hub-cloud' &&
      destination !== null &&
      listed.has(model) &&
      (onlinePermitted || shown.includes(model))
        ? [[model, destination]]
        : [],
    ),
  )
}

export function policyWrite(view: AiAssistPolicyView, patch: PolicyPatch): AiAssistPolicyWrite {
  const { policy, verdict } = view
  // A model that is gone answers nobody, and the hub would refuse the whole save for it.
  const gone = new Set(
    verdict.profiles.flatMap((one) => (one.blockedBy === 'profile-missing' ? [one.model] : [])),
  )
  const lists = {
    ...policy.automatic,
    ...(patch.chat !== undefined ? { chat: [...patch.chat] } : {}),
  }
  const automatic = Object.fromEntries(
    Object.entries(lists).map(([word, refs]) => [word, refs.filter((ref) => !gone.has(ref))]),
  )
  return {
    ...policy,
    automatic,
    features: featuresAfter(policy.features, patch.home),
    ...(patch.dailyTokensPerPerson !== undefined
      ? { dailyTokensPerPerson: patch.dailyTokensPerPerson }
      : {}),
    onlineDestinations: shownDestinations(
      view,
      new Set(Object.values(automatic).flat()),
      patch.shown ?? [],
    ),
  }
}

/** The least the hub takes as a daily limit. */
export const MIN_DAILY_UNITS = 1000

/** A typed limit; `null` = not a number the hub takes. */
export function dailyUnitsOf(typed: string): number | null {
  const value = Number(typed.trim())
  return /^\d+$/.test(typed.trim()) && Number.isSafeInteger(value) && value >= MIN_DAILY_UNITS
    ? value
    : null
}

/**
 * What the hub's verdict was computed from, as far as the page can see it: a change means the
 * verdict in hand is about models that are no longer what they were. `undefined` = not read yet.
 */
export function verdictInputsKey(inputs: readonly unknown[] | undefined): string | undefined {
  return inputs === undefined ? undefined : JSON.stringify(inputs)
}
