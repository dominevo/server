import { type IScopedLogger, MEDIA_AGE_STEPS, type MediaAgeStep } from '@dominevo/types'
import { readCertification } from './certifications.js'

const OLDEST_STEP: MediaAgeStep = 18

/** The step an age belongs to: the first one it does not exceed, the last one above them all. */
export function ageStepOf(age: number): MediaAgeStep {
  return MEDIA_AGE_STEPS.find((step) => step >= age) ?? OLDEST_STEP
}

/** A rating as its country's board writes it. */
interface RatedTitle {
  readonly certification: string | null
  readonly certificationCountry?: string | null
}

/** The step of an item's own rating; `null` when it has none that says an age. */
export type AgeOf = (details: RatedTitle | null | undefined) => MediaAgeStep | null

/** An {@link AgeOf} that names each rating it cannot read once, however many titles carry it. */
export function createAgeOf(logger: IScopedLogger): AgeOf {
  const named = new Set<string>()
  return (details) => {
    const certification = details?.certification ?? null
    const country = details?.certificationCountry ?? null
    const reading = readCertification(certification, country)
    if (reading.kind === 'age') return ageStepOf(reading.age)
    if (reading.kind === 'unknown' && certification !== null && !named.has(certification)) {
      named.add(certification)
      logger.warn('age rating not known: its titles count as not rated', {
        meta: { certification, country },
      })
    }
    return null
  }
}
