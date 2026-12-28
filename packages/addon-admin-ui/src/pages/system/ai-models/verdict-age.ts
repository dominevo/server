/**
 * Whether a verdict of the hub is still about the model on the page. Pure.
 *
 * The hub computes its verdict per read and announces nothing. A model edited since then may send
 * its text elsewhere, so until the next answer the page knows neither where it runs nor what it costs.
 */
import type { AiAssistPolicyView, AiModelRef, LlmProvider } from '@dominevo/types'

/** What decides where one model sends text; `provider` is `undefined` while the providers are unread. */
export interface ReachInputs {
  readonly record: string
  readonly provider: string | undefined
}
export type ReachInputsByModel = ReadonlyMap<AiModelRef, ReachInputs>

export function reachInputsOf(
  values: ReadonlyMap<AiModelRef, Readonly<Record<string, unknown>>>,
  providers: readonly LlmProvider[] | undefined,
): ReachInputsByModel {
  return new Map(
    [...values].map(([ref, form]) => {
      const provider = providers?.find(({ id }) => id === form['providerId'])
      return [
        ref,
        {
          record: JSON.stringify([form['providerId'], form['model'], form['modelRef']]),
          provider:
            provider === undefined
              ? undefined
              : JSON.stringify([provider.providerType, provider.providerConfig]),
        },
      ]
    }),
  )
}

function holds(then: ReachInputs | undefined, now: ReachInputs | undefined): boolean {
  // What was not read then or now cannot be compared: the answer stands until it can.
  if (then === undefined || now === undefined) return true
  if (then.record !== now.record) return false
  return (
    then.provider === undefined || now.provider === undefined || then.provider === now.provider
  )
}

/** The view without the verdicts given on models that are no longer what they were. */
export function viewThatHolds(
  view: AiAssistPolicyView,
  then: ReachInputsByModel,
  now: ReachInputsByModel,
): AiAssistPolicyView {
  const profiles = view.verdict.profiles.filter(({ model }) => holds(then.get(model), now.get(model)))
  return profiles.length === view.verdict.profiles.length
    ? view
    : { ...view, verdict: { ...view.verdict, profiles } }
}
