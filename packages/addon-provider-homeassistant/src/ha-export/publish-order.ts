/**
 * Which topics an EVENT has published since a given read began.
 *
 * A re-export reads state and publishes the answer; events publish on their own while that read is
 * in flight. The answer of a read is as old as the moment it was asked, so a value an event
 * published after that moment is newer and the read must not overwrite it — nothing would correct
 * it until the state changes again or the next full pass.
 *
 * Order is a counter, not a clock: a mark is taken BEFORE the read, every live publish is numbered,
 * and a topic numbered after the mark is newer than the answer.
 */
import type { StateValue } from './types.js'

export class PublishOrder {
  private sequence = 0
  /** topic → the number of its last live publish. Bounded by the exported topics. */
  private readonly livePublishes = new Map<string, number>()

  /** Take this BEFORE starting a read whose answer will be published. */
  mark(): number {
    return this.sequence
  }

  /** An event published these values. */
  noteLive(values: readonly StateValue[]): void {
    this.sequence += 1
    for (const value of values) this.livePublishes.set(value.topic, this.sequence)
  }

  /** The values of a read begun at `mark` that an event has since overtaken. */
  supersededSince(mark: number, values: readonly StateValue[]): ReadonlySet<StateValue> {
    return new Set(values.filter((value) => (this.livePublishes.get(value.topic) ?? 0) > mark))
  }
}
