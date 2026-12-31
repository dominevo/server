/** Which files are being sent to a player or converted now, as this process knows it. */
import type { MediaStreams } from '../stream-session.js'

/** A conversion nobody renewed for this many renewal periods is over. */
const MISSED_RENEWALS = 3

interface Conversion {
  readonly itemId: string
  readonly everyMs: number
  readonly until: number
}

export class FileActivity {
  private readonly reading = new Map<string, number>()
  private readonly conversions = new Map<string, Conversion>()

  constructor(private readonly now: () => number) {}

  /** A response of the file plane is being sent; call the answer when it ends. */
  hold(itemId: string): () => void {
    this.reading.set(itemId, (this.reading.get(itemId) ?? 0) + 1)
    let held = true
    return () => {
      if (!held) return
      held = false
      const left = (this.reading.get(itemId) ?? 1) - 1
      if (left <= 0) this.reading.delete(itemId)
      else this.reading.set(itemId, left)
    }
  }

  isReading(itemId: string): boolean {
    return this.reading.has(itemId)
  }

  converting(streamId: string, itemId: string, everyMs: number): void {
    const until = this.now() + everyMs * MISSED_RENEWALS
    this.conversions.set(streamId, { itemId, everyMs, until })
  }

  renewed(streamId: string): void {
    const held = this.conversions.get(streamId)
    if (held !== undefined) this.converting(streamId, held.itemId, held.everyMs)
  }

  ended(streamId: string): void {
    this.conversions.delete(streamId)
  }

  isConverting(itemId: string): boolean {
    const at = this.now()
    return [...this.conversions.values()].some((held) => held.itemId === itemId && held.until >= at)
  }
}

/** The stream methods, telling {@link FileActivity} which film is being converted. */
export function withConversions(streams: MediaStreams, activity: FileActivity): MediaStreams {
  return {
    ...streams,
    openStream: async (input) => {
      const answer = await streams.openStream(input)
      if (answer !== null && answer.delivery === 'stream') {
        activity.converting(answer.streamId, input.itemId, answer.renewEveryMs)
      }
      return answer
    },
    renewStream: async (input) => {
      const answer = await streams.renewStream(input)
      if (answer.state === 'ended') activity.ended(input.streamId)
      else activity.renewed(input.streamId)
      return answer
    },
    closeStream: (input) => {
      activity.ended(input.streamId)
      return streams.closeStream(input)
    },
  }
}
