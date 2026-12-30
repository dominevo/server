/** The pictures the playhead was sent to, until each is on the screen, and the newest that came. */
import type { PicturePart } from '../sink'
import type { AnsweredStep } from './steps-asked'
import type { ArrivedPicture } from './timeline-input'
import type { Awaited } from './timeline-parts'

type Placed = Pick<ArrivedPicture, 'part' | 'timeMs'>

export interface Expected extends Placed {
  /** What is over once it is on the screen. */
  readonly reaches: Awaited | null
  readonly step: AnsweredStep | null
}

export class ExpectedPictures {
  /** Every picture of the recording that came is on the screen, or was. */
  isAllDrawn = false
  private expected: readonly Expected[] = []
  private newest: Placed | null = null

  constructor(private readonly tellStep: (step: AnsweredStep | null, isDrawn: boolean) => void) {}

  /** None came yet. */
  get isEmpty(): boolean {
    return this.newest === null
  }

  came({ part, timeMs }: Placed): void {
    this.newest = { part, timeMs }
    this.isAllDrawn = false
  }

  add(expected: Expected): void {
    this.expected = [...this.expected, expected]
  }

  /** @returns all that are reached with it, or were passed. None: it is not what is waited for. */
  drawn(part: PicturePart, timeMs: number): readonly Expected[] {
    const { newest, expected } = this
    this.isAllDrawn = newest?.part === part && timeMs >= newest.timeMs
    const at = expected.findLastIndex((one) => one.part === part && one.timeMs <= timeMs)
    const reached = expected.slice(0, at + 1)
    this.expected = expected.slice(at + 1)
    for (const one of reached) this.tellStep(one.step, one === reached.at(-1))
    return reached
  }

  /** They are not wanted any more. */
  drop(): void {
    const { expected } = this
    this.expected = []
    for (const { step } of expected) this.tellStep(step, false)
  }

  /** Their stream is gone. */
  forget(): void {
    this.drop()
    this.newest = null
  }
}
