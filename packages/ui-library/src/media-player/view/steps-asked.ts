/**
 * The steps a person asked for, until each is on the screen. The hub answers with a picture that
 * stands. A step back brings a `run` with its number; one forward goes on in the run there is, without
 * a number; and where there is no other picture nothing comes at all.
 */

/** Longer than any read of the hub. */
export const STEP_MAX_MS = 12_000

interface Asked {
  readonly cmd: number
  /** `undefined`: no step, but the way back to the picture that is shown, before the first step. */
  readonly stepId: string | null | undefined
  readonly timer: ReturnType<typeof setTimeout>
}

/** Whoever has it says what became of it. `undefined`: it was no step. */
export type AnsweredStep = Pick<Asked, 'stepId'>

export class StepsAsked {
  private asked: readonly Asked[] = []

  constructor(private readonly tell: (stepId: string | null, isDrawn: boolean) => void) {}

  /** The hub is sent to the picture on the screen first; its answer is no step. */
  returnsFirst(cmd: number): void {
    this.add(cmd, undefined)
  }

  add(cmd: number, stepId: string | null | undefined): void {
    const timer = setTimeout(() => this.over(cmd), STEP_MAX_MS)
    this.asked = [...this.asked, { cmd, stepId, timer }]
  }

  get isWaiting(): boolean {
    return this.asked.length > 0
  }

  has(cmd: number | undefined): boolean {
    return this.asked.some((one) => one.cmd === cmd)
  }

  /**
   * A picture that stands came. @param cmd of its run, when it is the first of it.
   * @returns `null`: it is of before, and nobody waits for it.
   */
  answeredBy(cmd: number | undefined): AnsweredStep | null {
    const at = this.asked.findIndex((one) => one.cmd === cmd)
    const [first] = this.asked
    // Without a number it can only be a step, and never the way back.
    if (first === undefined || (at === -1 && first.stepId === undefined)) return null
    const answered = this.asked[Math.max(0, at)] ?? first
    this.drops(this.asked.slice(0, Math.max(0, at)))
    this.takesOut(answered)
    return { stepId: answered.stepId }
  }

  /** The hub said no to one of them, or it does not answer. */
  over(cmd: number | undefined): void {
    const found = this.asked.find((one) => one.cmd === cmd)
    if (found !== undefined) this.drops([found])
  }

  /** Another command took their place. */
  forget(): void {
    this.drops(this.asked)
  }

  private drops(asked: readonly Asked[]): void {
    for (const one of asked) {
      this.takesOut(one)
      if (one.stepId !== undefined) this.tell(one.stepId, false)
    }
  }

  private takesOut(asked: Asked): void {
    clearTimeout(asked.timer)
    this.asked = this.asked.filter((one) => one !== asked)
  }
}
