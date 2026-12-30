/** What the hub was asked, which of its answers still count, and whether the picture is on the screen. */
import type { Awaited } from './timeline-parts'

export class HubQuestions {
  awaited: Awaited | null = null
  private lastCmd = 0
  /** What answers a command before this one is of no use any more. */
  private floor = 0
  /** That command has no answer yet: what comes without a number is of before. */
  private isFloorOpen = false

  next(): number {
    this.lastCmd += 1
    return this.lastCmd
  }

  /** Nobody waits for its picture, and what was asked before is not wanted any more. */
  overtakes(): number {
    this.floor = this.next()
    this.isFloorOpen = true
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

  /** Another stream, or none: only what it begins with is waited for. */
  isNew(awaited: Awaited | null): void {
    this.isFloorOpen = false
    this.awaited = awaited
  }

  /** The newest one waits for its answer, and nothing the hub sends is of it yet. */
  get isUnanswered(): boolean {
    return this.isFloorOpen
  }

  isOld(cmd: number | undefined): boolean {
    return cmd === undefined ? this.isFloorOpen : cmd < this.floor
  }

  /**
   * The newest one has its answer, and what follows is of now, whatever its number: the hub does a
   * `resume` or a `setRate` that it heard before a position only after the picture there.
   */
  isAnswered(cmd: number | undefined): void {
    if (cmd === undefined) return
    this.isFloorOpen = false
    this.floor = 0
    const { awaited } = this
    if (awaited !== null && awaited.isAnswered !== true && cmd >= (awaited.cmd ?? 0)) {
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
