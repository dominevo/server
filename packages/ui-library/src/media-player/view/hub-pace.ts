/** Whether the hub stands, and how fast it plays, as it was told on this stream. */
import type { StreamCommand } from '../connection'

type PaceCommand = Extract<StreamCommand, { t: 'pause' | 'resume' | 'setRate' }>

export class HubPace {
  /** `null`: it stood when the view asked for the live picture, and forgets that only if it goes there. */
  private isPaused: boolean | null = false
  /** A stream starts at normal speed. */
  private rate = 1
  private rateCmd: number | null = null
  /** The one that brought the hub in line again: a second no is not answered. */
  private pauseCmd: number | null = null

  constructor(
    private readonly nextCmd: () => number,
    /** Nothing is told to a stream that is not open. */
    private readonly send: (command: PaceCommand) => void,
  ) {}

  /** Another stream. */
  isNew(): void {
    this.isPaused = false
    this.rate = 1
  }

  /** The live picture was asked for. A hub that does not go there stands on. */
  asksForLive(): void {
    if (this.isPaused === true) this.isPaused = null
  }

  /** Each `pause` and `resume` that went out, whoever sent it. */
  told(t: 'pause' | 'resume'): void {
    this.isPaused = t === 'pause'
  }

  fitsPause(isPaused: boolean): void {
    if (isPaused !== this.isPaused) {
      this.send({ t: isPaused ? 'pause' : 'resume', cmd: this.nextCmd() })
    }
  }

  fitsRate(rate: number): void {
    if (rate === this.rate) return
    this.rate = rate
    const cmd = this.nextCmd()
    this.rateCmd = cmd
    this.send({ t: 'setRate', rate, cmd })
  }

  /**
   * The hub was in no recording when it heard that, and is as before.
   * @param isPaused what it should be. `null`: the view is live, and it does not matter.
   */
  pauseRefused(
    command: 'pause' | 'resume',
    cmd: number | undefined,
    isPaused: boolean | null,
  ): void {
    this.isPaused = command === 'resume'
    if (isPaused === null || isPaused === this.isPaused || cmd === this.pauseCmd) return
    const again = this.nextCmd()
    this.pauseCmd = again
    this.send({ t: isPaused ? 'pause' : 'resume', cmd: again })
  }

  /** @param served what it plays at, which may be less than was asked. @returns whether it is the answer. */
  rateAnswered(cmd: number | undefined, served: number): boolean {
    if (cmd === undefined || cmd !== this.rateCmd) return false
    this.rate = served
    return true
  }

  /** @returns whether it was the newest speed, and `served` holds again. */
  rateRefused(cmd: number | undefined, served: number): boolean {
    if (cmd !== this.rateCmd) return false
    this.rate = served
    return true
  }
}
