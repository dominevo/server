/** How a timeline tells its news: a state once, a position four times a second, and nothing after its end. */
import type { AnsweredStep } from './steps-asked'
import type { ViewTimelineInput } from './timeline-input'
import type { TimelineNews, TimelineState } from './timeline-news'

const POSITION_EVERY_MS = 250

export class TimelineVoice {
  /** What was told last. */
  state: TimelineState | null = null
  private positionAt = -Infinity
  private position: number | null = null
  private isOver = false

  constructor(private readonly input: Pick<ViewTimelineInput, 'tell' | 'now'>) {}

  isIn(state: TimelineState): void {
    if (state === this.state) return
    this.state = state
    this.tell({ kind: 'state', state })
  }

  /** @param isAsked a person waits for it: it is told at once. */
  isAt(atMs: number, isAsked: boolean): void {
    const now = this.input.now()
    if (atMs === this.position || (!isAsked && now - this.positionAt < POSITION_EVERY_MS)) return
    this.positionAt = now
    this.position = atMs
    this.tell({ kind: 'position', atMs })
  }

  step(step: AnsweredStep | null, isDrawn: boolean): void {
    if (step?.stepId !== undefined) this.tell({ kind: 'step', stepId: step.stepId, isDrawn })
  }

  refuse(command: string, reason: string): void {
    this.tell({ kind: 'refused', command, reason })
  }

  tell(news: TimelineNews): void {
    if (!this.isOver) this.input.tell(news)
  }

  close(): void {
    this.isOver = true
  }
}
