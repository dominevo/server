import { z } from 'zod'

/** What a caller asks of one mute: off, forever, or until an instant (epoch ms). */
export const MuteInputSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('off') }),
  z.object({ mode: z.literal('forever') }),
  z.object({ mode: z.literal('until'), until: z.number().int().positive() }),
])
export type MuteInput = z.infer<typeof MuteInputSchema>

/** The mute of a scope at one instant: `until` is null when it is forever or not muted. */
export interface MuteReading {
  readonly muted: boolean
  readonly until: number | null
}

/** What a mute is stored as: `muted` with no `mutedUntil` is muted forever. */
export interface MuteState {
  readonly muted: boolean
  readonly mutedUntil?: number | null
}

/**
 * The ONE interpreter of a mute. Not muted unless `muted`; muted forever without a `mutedUntil`;
 * otherwise muted strictly before it (the instant itself is already unmuted). Nothing flips at the
 * instant: the reader compares it to the clock.
 */
export function muteAt(state: MuteState | null | undefined, now: number): MuteReading {
  if (state?.muted !== true) return { muted: false, until: null }
  const until = state.mutedUntil
  if (until === null || until === undefined) return { muted: true, until: null }
  return until > now ? { muted: true, until } : { muted: false, until: null }
}
