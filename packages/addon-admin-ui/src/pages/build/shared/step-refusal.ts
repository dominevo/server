import type { SchedulerInput } from '@dominevo/types'
import type { TFunction } from 'i18next'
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

const CODE_PREFIX = /^\[[a-z0-9-]+\]\s*/

function pointLabel(
  point: SchedulerInput['profiles'][number]['points'][number],
  index: number,
): string {
  const at = point.at
  if (at.kind === 'clock') {
    return `${String(at.hh).padStart(2, '0')}:${String(at.mm).padStart(2, '0')}`
  }
  return String(index + 1)
}

/**
 * The refusal of a save in words for the banner: the error code and the raw path give way to
 * "Profile X, point 08:00, step 2: <why>" (a scheduler, from the input that was sent) or "Step 2:
 * <why>" (an action, an automation). The step selection still reads the raw message
 * ({@link stepRefusalOf}); only what the operator reads changes.
 */
export function refusalSentence(
  message: string,
  t: TFunction,
  sent?: SchedulerInput | null,
): string {
  const bare = message.replace(CODE_PREFIX, '')
  const hit = stepRefusalOf(bare)
  if (hit === null) return bare
  const step = hit.step + 1
  const profile = hit.profile === undefined ? undefined : sent?.profiles[hit.profile]
  const point = hit.point === undefined ? undefined : profile?.points[hit.point]
  if (profile !== undefined && point !== undefined && hit.point !== undefined) {
    return t(
      'build.stepRefusal.inPoint',
      'Profile "{{profile}}", point {{point}}, step {{step}}: {{text}}',
      {
        profile: profile.name,
        point: pointLabel(point, hit.point),
        step,
        text: hit.text,
      },
    )
  }
  return t('build.stepRefusal.inStep', 'Step {{step}}: {{text}}', { step, text: hit.text })
}
