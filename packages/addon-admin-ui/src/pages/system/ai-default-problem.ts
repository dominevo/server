/**
 * What the Defaults card says about a default that answers nobody (planning#1565): the reason, and
 * what stops working. The hub judges the stored default (`llm.getDefaults` -> `problem`); a pick
 * that is not saved yet is judged here, from the profile's own row, before the hub refuses it.
 */
import type { LlmDefaultProblem, LlmDefaultSelector, LlmDefaultStatus } from '@dominevo/types'
import type { LinkableInstance } from '@dominevo/ui-library'
import { useSystem } from '@dominevo/ui-library'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { DEFAULTS_KEY, profileModel, profileSupportsVision } from './ai-page.helpers'

type Translate = (key: string, vars?: Record<string, unknown>) => string

/** The stored defaults. One query, shared by the Defaults card and the profiles table. */
export function useAiDefaults(): UseQueryResult<readonly LlmDefaultStatus[]> {
  const system = useSystem()
  return useQuery({
    queryKey: DEFAULTS_KEY,
    queryFn: (): Promise<readonly LlmDefaultStatus[]> =>
      system.trpcClient.llm.getDefaults.query({}),
  })
}

/** What is known of the defaults: one that was not read is not one that is not set (D315). */
export type AiDefaultsRead =
  | { readonly state: 'pending' }
  | { readonly state: 'failed' }
  | { readonly state: 'answered'; readonly defaults: readonly LlmDefaultStatus[] }

export function defaultsReadOf(query: UseQueryResult<readonly LlmDefaultStatus[]>): AiDefaultsRead {
  // `status`, not `data`: a refetch that failed keeps the older answer in `data`.
  if (query.status === 'success') return { state: 'answered', defaults: query.data }
  return { state: query.status === 'error' ? 'failed' : 'pending' }
}

/** One pick of the card: a selector has one default. */
export function selectorKeyOf(selector: LlmDefaultSelector): string {
  return 'consumer' in selector ? `consumer:${selector.consumer}` : `purpose:${selector.purpose}`
}

/** Why this profile could not answer as this default, from its row; `null` = nothing seen here. */
export function problemOfPick(
  profile: LinkableInstance | undefined,
  selector: LlmDefaultSelector,
): LlmDefaultProblem | null {
  if (profile === undefined) return 'missing'
  if (typeof profile.formValues.providerId !== 'string') return 'not-served'
  if (!profile.enabled) return 'disabled'
  if (profileModel(profile) === '') return 'no-model'
  const vision = 'purpose' in selector && selector.purpose === 'vision'
  return vision && !profileSupportsVision(profile) ? 'no-vision' : null
}

/**
 * Why a STORED default does not answer. The hub judges it; where the hub says nothing (an addon
 * older than `problem`, or an answer from before the profile changed) the page still says the two
 * things its own rows prove. Whether a node's model sees pictures only the hub knows.
 */
export function problemOfStored(
  stored: LlmDefaultStatus,
  profiles: readonly LinkableInstance[] | undefined,
): LlmDefaultProblem | null {
  if (stored.problem !== undefined) return stored.problem
  if (profiles === undefined) return null
  const seen = problemOfPick(
    profiles.find((p) => p.id === stored.profileId),
    stored.selector,
  )
  return seen === 'missing' || seen === 'disabled' ? seen : null
}

const REASON_KEY: Readonly<Record<LlmDefaultProblem, string>> = {
  missing: 'ai.problemMissing',
  disabled: 'ai.problemDisabled',
  'not-served': 'ai.problemNotServed',
  'no-model': 'ai.problemNoModel',
  'no-vision': 'ai.problemNoVision',
}

/** The reason and what it stops, as one line. */
export function problemLine(
  problem: LlmDefaultProblem,
  selector: LlmDefaultSelector,
  t: Translate,
): string {
  const stops =
    'consumer' in selector
      ? t('ai.stopsConsumer', { consumer: selector.consumer })
      : t(selector.purpose === 'vision' ? 'ai.stopsVision' : 'ai.stopsText')
  return `${t(REASON_KEY[problem])} ${stops}`
}

/** The short name of a default, for a badge or a sentence that lists several. */
export function defaultName(selector: LlmDefaultSelector, t: Translate): string {
  if ('consumer' in selector) return selector.consumer
  return t(selector.purpose === 'vision' ? 'ai.defaultForVision' : 'ai.defaultForText')
}

/** The defaults that name this profile. */
export function defaultsUsing(
  defaults: readonly LlmDefaultStatus[],
  profileId: string,
  t: Translate,
): readonly string[] {
  return defaults.filter((d) => d.profileId === profileId).map((d) => defaultName(d.selector, t))
}
