/** What the hub was asked, which of its answers still count, and whether the picture is on the screen. */
import type { Awaited } from './timeline-parts'

export class HubQuestions {
  awaited: Awaited | null = null
  private lastCmd = 0
  /** What answers a command before this one is of no use any more. */
  private floor = 0
  /** That command has no answer yet: what comes without a number is of before. */
  private isFloorOpen = false
  /** Whether a `pause` came after that command, and was done. */
  private overtaker: 'none' | 'pause-sent' | 'pause-done' = 'none'

  next(): number {
    this.lastCmd += 1
    return this.lastCmd
  }

  /** Nobody waits for its picture, and what was asked before is not wanted any more. */
  overtakes(): number {
    this.floor = this.next()
    this.isFloorOpen = true
    this.overtaker = 'none'
    return this.floor
  }

  asks(command: string, isQuiet = false): number {
    const cmd = this.overtakes()
    this.awaited = { cmd, command, isQuiet }
    return cmd
  }

  /** The hub was asked for it already, and shows something else first. */
  asksStill(command: string): void {
    this.awaited = { cmd: this.floor, command }
  }

  /** A whole drag is one command: its pictures come later than its newest position. */
  asksForDrag(): void {
    this.floor = this.lastCmd + 1
    this.isFloorOpen = false
  }

  /**
   * The newest one was refused. What the hub does of the commands before it is not wanted either,
   * but for the one it still looks for.
   */
  isRefused(waiting: Awaited | null): void {
    this.isNew(waiting)
    if (waiting !== null) this.floor = waiting.cmd ?? 0
  }

  /** Another stream, or none: only what it begins with is waited for. */
  isNew(awaited: Awaited | null): void {
    this.isFloorOpen = false
    this.awaited = awaited
    this.overtaker = 'none'
  }

  /** A `pause` before the picture overtakes the question: the hub may answer it by its `state` alone. */
  tells(t: 'pause' | 'resume'): void {
    this.overtaker = t === 'pause' ? 'pause-sent' : 'none'
  }

  hubStands(): void {
    if (this.overtaker === 'pause-sent') this.overtaker = 'pause-done'
  }

  /** What comes without a number is of the question that a `pause` overtook. */
  private get isOvertaken(): boolean {
    return this.isFloorOpen && this.overtaker === 'pause-done'
  }

  /** The newest one waits for its answer, and nothing the hub sends is of it yet. */
  get isUnanswered(): boolean {
    return this.isFloorOpen
  }

  isOld(cmd: number | undefined): boolean {
    return cmd === undefined ? this.isFloorOpen && !this.isOvertaken : cmd < this.floor
  }

  /** Whether a run with this number was asked for, and not begun by the hub alone. */
  isAskedFor(cmd: number | undefined): boolean {
    return cmd !== undefined || this.awaited?.cmd === null || this.isOvertaken
  }

  /**
   * The newest one has its answer, and what follows is of now, whatever its number: the hub does a
   * `resume` or a `setRate` that it heard before a position only after the picture there.
   */
  isAnswered(cmd: number | undefined): void {
    if (cmd === undefined && !this.isOvertaken) return
    this.isFloorOpen = false
    this.floor = 0
    const { awaited } = this
    if (
      awaited !== null &&
      awaited.isAnswered !== true &&
      (cmd ?? Infinity) >= (awaited.cmd ?? 0)
    ) {
      this.awaited = { ...awaited, isAnswered: true }
    }
  }

  /** @returns what is over once the first picture of this run is on the screen. */
  answeredBy(isAnswer: boolean): Awaited | null {
    const { awaited } = this
    const isIt = awaited !== null && (awaited.cmd === null || awaited.isAnswered === true)
    return isAnswer && isIt ? awaited : null
  }

  isOver(): void {
    this.isNew(null)
  }
}
