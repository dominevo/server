/** What a timeline refuses without the hub, and says so. */
import { positionOf } from './timeline-asks'
import type { ViewTimelineInput } from './timeline-input'
import type { TimelineVoice } from './timeline-voice'

export const UNSUPPORTED = 'command-unsupported'
export const BAD = 'bad-request'

export interface TimelineGateInput extends Pick<ViewTimelineInput, 'isServed'> {
  readonly voice: Pick<TimelineVoice, 'refuse'>
  readonly isRecorded: () => boolean
  readonly isOver: () => boolean
}

export class TimelineGate {
  constructor(private readonly input: TimelineGateInput) {}

  refuses(command: string): boolean {
    if (this.input.isOver()) return true
    if (this.input.isServed() !== false) return false
    this.input.voice.refuse(command, UNSUPPORTED)
    return true
  }

  refusesOnLive(command: string): boolean {
    if (this.refuses(command)) return true
    if (this.input.isRecorded()) return false
    this.input.voice.refuse(command, UNSUPPORTED)
    return true
  }

  /** `null`: it is refused. */
  positionFor(command: string, atMs: number): number | null {
    if (this.refuses(command)) return null
    const at = positionOf(atMs)
    if (at === null) this.input.voice.refuse(command, BAD)
    return at
  }
}
