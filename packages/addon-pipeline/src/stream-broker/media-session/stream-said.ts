/**
 * What the page was told of each open stream, kept for who asks about the connection
 * (planning#1792): the quality on the wire, whether sound is sent, and how many runs began.
 */
import type { HubMessage } from '@dominevo/types'

export interface StreamSaid {
  /** `null`: nothing was said of it yet. */
  readonly served: string | null
  readonly codecPath: string | null
  readonly reduced: string | null
  /** `null`: the hub said neither that sound is sent nor that it is not. */
  readonly sound: boolean | null
  /** One, and one more for each time the source was dialled again. */
  readonly runs: number
}

export const NOTHING_SAID: StreamSaid = {
  served: null,
  codecPath: null,
  reduced: null,
  sound: null,
  runs: 0,
}

export class SaidOfStreams {
  private readonly said = new Map<number, StreamSaid>()

  /** Every control message of the hub passes here. */
  heard(message: HubMessage): void {
    if (message.t === 'opened' || message.t === 'profile') {
      const { served, codecPath, reduced } = message
      this.keep(message.stream, { served, codecPath, reduced })
    } else if (message.t === 'run') {
      this.keep(message.stream, { runs: this.of(message.stream).runs + 1 })
    } else if (message.t === 'audio') {
      this.keep(message.stream, { sound: message.on })
    }
  }

  of(stream: number): StreamSaid {
    return this.said.get(stream) ?? NOTHING_SAID
  }

  /** The stream is over. @returns what was said of it. */
  forget(stream: number): StreamSaid {
    const said = this.of(stream)
    this.said.delete(stream)
    return said
  }

  private keep(stream: number, more: Partial<StreamSaid>): void {
    this.said.set(stream, { ...this.of(stream), ...more })
  }
}
