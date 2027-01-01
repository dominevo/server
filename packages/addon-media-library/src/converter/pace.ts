/**
 * How fast a child makes a film, on its LATEST work only: what it did an hour ago says nothing of
 * now, and a hub that got slow must not be covered by the time it was fast.
 *
 * Work is counted between two pictures of the same child, and nowhere else. What a child does
 * before its first picture (its start, its seek) and after its last one (the stretch a seek threw
 * away) is not its pace: a player that seeks often is not a slow hub. While a child that should be
 * giving pictures gives none, that silence is work with no film, so a hub too slow to give even one
 * is still seen.
 */

interface Step {
  readonly workMs: number
  readonly filmSec: number
}

interface PicturePoint {
  /** The child's work in all, when the picture arrived. */
  readonly workMs: number
  /** Where in the film the picture is. */
  readonly filmSec: number
}

export interface RecentPace {
  /** The latest work looked at: about the stretch asked for, less when there is less. */
  readonly workedMs: number
  /** The film made in it. */
  readonly filmSec: number
}

export class Pace {
  private steps: readonly Step[] = []
  /** The latest picture of the child that works now; `null` before its first. */
  private last: PicturePoint | null = null
  /** The work in all when that child last gave a picture, or started; `null`: no child. */
  private silentSince: number | null = null

  /** `stretchMs`: how much of the latest work is kept and judged. */
  constructor(private readonly stretchMs: number) {}

  /** A child starts, when its stream had worked `workMs` in all. */
  started(workMs: number): void {
    this.last = null
    this.silentSince = workMs
  }

  /** The child gave the picture at `filmSec` of the film. */
  picture(workMs: number, filmSec: number): void {
    const { last } = this
    if (last !== null) {
      const step = {
        workMs: Math.max(0, workMs - last.workMs),
        filmSec: Math.max(0, filmSec - last.filmSec),
      }
      this.steps = this.trimmed([...this.steps, step])
    }
    this.last = { workMs, filmSec }
    this.silentSince = workMs
  }

  /** The child is gone: what it did since its last picture is nobody's pace. */
  stopped(): void {
    this.last = null
    this.silentSince = null
  }

  /** The latest stretch of work, when the stream has worked `workMs` in all. */
  recent(workMs: number): RecentPace {
    let workedMs = this.silentSince === null ? 0 : Math.max(0, workMs - this.silentSince)
    let filmSec = 0
    for (let at = this.steps.length - 1; at >= 0 && workedMs < this.stretchMs; at -= 1) {
      const step = this.steps[at]
      if (step === undefined) break
      workedMs += step.workMs
      filmSec += step.filmSec
    }
    return { workedMs, filmSec }
  }

  /** No more steps than the stretch needs. */
  private trimmed(steps: readonly Step[]): readonly Step[] {
    let workMs = 0
    let from = steps.length
    while (from > 0 && workMs < this.stretchMs) {
      from -= 1
      workMs += steps[from]?.workMs ?? 0
    }
    return steps.slice(from)
  }
}
