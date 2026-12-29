import { wrapMediaRun } from '@dominevo/types'
import { PictureWriter } from './picture-writer.js'
import { StreamTimeline } from './stream-timeline.js'

/**
 * What goes on through a whole stream, whichever source it shows: the count of its runs, its time,
 * which only grows, and the configs its page has. A stream that goes from live to a recording and
 * back hands the same line to each.
 */
export class StreamLine {
  readonly timeline = new StreamTimeline()
  readonly writer: PictureWriter
  private run = 0

  constructor(stream: number) {
    this.writer = new PictureWriter(stream)
  }

  nextRun(): number {
    // 0 is no run: a stream that shows nothing yet.
    this.run = wrapMediaRun(this.run + 1) || 1
    return this.run
  }
}
