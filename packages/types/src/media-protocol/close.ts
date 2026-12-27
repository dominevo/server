/**
 * Why a connection ends: in `bye`, and again in the close code of the socket in case the message is
 * lost. A data channel has no close code: there `bye` is the only carrier of the reason.
 */
import { z } from 'zod'
import { openWordSchema } from './message-fields.js'

export const MEDIA_CLOSE_CODES = {
  normal: 1000,
  /** What this person may view changed: connect again and ask again. Not a fault. */
  'access-changed': 4001,
  /** Signed out, or the user is gone. */
  'signed-out': 4002,
  'credential-expired': 4003,
  'hub-stopping': 4004,
  /** The peer took nothing for too long. */
  'peer-stalled': 4005,
  'protocol-error': 4006,
  /** This connection has no stream ids left: connect again, and go on. Not a fault. */
  'ids-used-up': 4007,
} as const

export const MediaByeReasonSchema = openWordSchema([
  'normal',
  'access-changed',
  'signed-out',
  'credential-expired',
  'hub-stopping',
  'peer-stalled',
  'protocol-error',
  'ids-used-up',
])
export type MediaByeReason = z.infer<typeof MediaByeReasonSchema>

export const MediaByeSchema = z.object({ t: z.literal('bye'), reason: MediaByeReasonSchema })

/** The reason a close code carries, `null` for a code that is not ours (a lost link, a proxy). */
export function mediaByeReasonOf(code: number): MediaByeReason | null {
  const found = Object.entries(MEDIA_CLOSE_CODES).find(([, value]) => value === code)
  return found === undefined ? null : MediaByeReasonSchema.parse(found[0])
}
