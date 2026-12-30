/**
 * When a stretch of sound is to be heard, so that it is at the picture. All times but `startMs` are seconds
 * of the audio context. A stretch follows the one before without a hole; where the two clocks go apart, a
 * little of it is heard twice or left out, which nobody hears. What is far off starts again.
 */

/** Two stretches overlap for so long, one going and the other coming. */
export const FADE_S = 0.005
/** From now to the first sound that can still be placed. */
export const READY_S = 0.04
/** So late a stretch that follows cannot be placed any more. */
const LAST_MOMENT_S = 0.002
const OFF_FROM_S = 0.035
const OFF_TO_S = 0.004
/** For each stretch. */
const SHIFT_MAX_S = 0.008
const JUMP_S = 0.15
/** How long it is remembered how late the sound was. */
const WATCHED_MS = 30_000
/** Later than that it is not at the picture any more, whatever is done. */
export const BEHIND_MAX_MS = 1_000

export interface PlacingFacts {
  readonly startMs: number
  readonly durationS: number
  readonly nowS: number
  /** Of the picture on the screen, now. */
  readonly pictureMs: number
  /** Sound that is here beyond the picture. A stretch that is late although there is more was held up here. */
  readonly leftMs: number
}

export interface SoundPlace {
  readonly atS: number
  /** So much of the beginning is left out; below zero: so much of what was before it is heard again. */
  readonly intoS: number
  readonly endS: number
  /** What was placed before is over there. */
  readonly isNewStart: boolean
}

export class SoundPlacing {
  /** Where the last one ends. */
  private seamS: number | null = null
  private isCorrecting = false
  private late: readonly { readonly at: number; readonly byMs: number }[] = []

  /** How far behind the picture the sound is, because it comes so late. */
  get behindMs(): number {
    return Math.max(0, ...this.late.map(({ byMs }) => byMs))
  }

  /** Nothing follows what was placed. */
  breaks(): void {
    this.seamS = null
    this.isCorrecting = false
  }

  /** Another stream has its own lateness. */
  forgets(): void {
    this.breaks()
    this.late = []
  }

  /** @returns `null`: it is over already. */
  place({ startMs, durationS, nowS, pictureMs, leftMs }: PlacingFacts): SoundPlace | null {
    const atPictureS = nowS + (startMs - pictureMs) / 1000
    const isLast = leftMs < (durationS + 2 * READY_S) * 1000
    this.notes(nowS, isLast ? (nowS + READY_S - atPictureS) * 1000 : 0)
    const dueS = atPictureS + this.behindMs / 1000
    const { seamS } = this
    const offS = seamS === null ? 0 : dueS - seamS
    const isTooLate = seamS !== null && seamS - FADE_S < nowS + LAST_MOMENT_S
    if (seamS === null || isTooLate || Math.abs(offS) > JUMP_S) {
      const atS = Math.max(dueS, nowS + READY_S)
      const intoS = atS - dueS
      if (intoS >= durationS - FADE_S) return null
      this.isCorrecting = false
      return this.placed({ atS, intoS, endS: dueS + durationS, isNewStart: true })
    }
    this.isCorrecting = Math.abs(offS) > (this.isCorrecting ? OFF_TO_S : OFF_FROM_S)
    const shiftS = this.isCorrecting ? Math.min(SHIFT_MAX_S, Math.max(-SHIFT_MAX_S, offS)) : 0
    const endS = seamS + durationS + shiftS
    return this.placed({ atS: seamS, intoS: -shiftS, endS, isNewStart: false })
  }

  private placed(place: SoundPlace): SoundPlace {
    this.seamS = place.endS
    return place
  }

  private notes(nowS: number, byMs: number): void {
    const at = nowS * 1000
    this.late = this.late.filter((one) => at - one.at < WATCHED_MS)
    if (byMs > 0 && byMs <= BEHIND_MAX_MS) this.late = [...this.late, { at, byMs }]
  }
}
