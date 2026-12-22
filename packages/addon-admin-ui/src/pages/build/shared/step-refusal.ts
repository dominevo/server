import { useState } from 'react'

/**
 * A save the server refuses names the step at fault in its message: a scheduler
 * as `profiles.P.points.Q.steps.S: <why>`, an action as `steps.S: <why>` (`S`
 * counts the top-level steps of the list the check was handed). The editors show the text on that step
 * as well as in the general notice, so the operator sees which step to fix.
 */
export interface StepRefusal {
  readonly profile?: number
  readonly point?: number
  readonly step: number
  /** The reason, without the path. */
  readonly text: string
}

const STEP_PATH = /(?:profiles\.(\d+)\.points\.(\d+)\.)?steps\.(\d+): (.+)$/s

export function stepRefusalOf(message: string): StepRefusal | null {
  const hit = STEP_PATH.exec(message)
  if (hit === null) return null
  const [, profile, point, step, text] = hit
  if (step === undefined || text === undefined) return null
  return {
    ...(profile === undefined ? {} : { profile: Number(profile) }),
    ...(point === undefined ? {} : { point: Number(point) }),
    step: Number(step),
    text,
  }
}

/**
 * The refusal of the last save as a `stepIssues` map for an `ActionList`, for as
 * long as the draft is the one that was refused: any edit lets it go, so it can
 * never point at a step that has since moved.
 */
export function useStepIssues<T>(
  error: string | null,
  draft: T,
): ReadonlyMap<number, string> | undefined {
  const [seen, setSeen] = useState<{ readonly error: string | null; readonly draft: T }>({
    error,
    draft,
  })
  if (seen.error !== error) setSeen({ error, draft })
  if (error === null || seen.draft !== draft) return undefined
  const hit = stepRefusalOf(error)
  return hit === null ? undefined : new Map([[hit.step, hit.text]])
}
