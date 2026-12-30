/** Steps the reader takes at once; one more would be left out by it without a word. */
const STEPS_MAX = 16

/** The numbers of the steps that the reader works off, one after the other. */
export class StepsUnderWay {
  private cmds: readonly (number | undefined)[] = []

  /** `false`: it has enough, and this one is overtaken. */
  begins(cmd: number | undefined): boolean {
    if (this.cmds.length >= STEPS_MAX) return false
    this.cmds = [...this.cmds, cmd]
    return true
  }

  /** The number of the step that is worked off now. */
  answers(): number | undefined {
    return this.cmds[0]
  }

  /** Worked off, also when there was no picture to go to. */
  done(): void {
    this.cmds = this.cmds.slice(1)
  }

  get isIdle(): boolean {
    return this.cmds.length === 0
  }

  forget(): void {
    this.cmds = []
  }
}
