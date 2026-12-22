/**
 * Why a read did not answer, as a closed set: the caller of an ops tool never sees the raw error
 * text (it can name nodes, paths or devices); the original is logged on the hub, tagged.
 */
import { z } from 'zod'

export const ReadFailureCodeSchema = z.enum(['timeout', 'unavailable', 'failed'])
export type ReadFailureCode = z.infer<typeof ReadFailureCodeSchema>

/** A raw error message reduced to a code the caller may see; the message itself is never returned. */
export function failureCodeOf(reason: string): ReadFailureCode {
  if (/time(d)?[ -]?out|ETIMEDOUT|deadline/i.test(reason)) return 'timeout'
  if (
    /unavailable|not available|no provider|offline|ECONNREFUSED|ECONNRESET|not found/i.test(reason)
  )
    return 'unavailable'
  return 'failed'
}
