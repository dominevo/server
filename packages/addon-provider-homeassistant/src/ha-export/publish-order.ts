/**
 * Which topics an EVENT has published since a given read began.
 *
 * A re-export reads state and publishes the answer; events publish on their own while that read is
 * in flight. The answer of a read is as old as the moment it was asked, so a value an event
 * published after that moment is newer and the read must not overwrite it — nothing would correct
 * it until the state changes again or the next full pass.
 *
 * Order is a counter, not a clock: a mark is taken BEFORE each read, every live publish is
 * numbered, and a topic numbered after the mark is newer than the answer.
 */
import type { StateValue } from './types.js'

export class PublishOrder {
  private sequence = 0
  /** deviceKey → topic → the number of its last live publish. Pruned by {@link retain}. */
  private readonly livePublishes = new Map<string, Map<string, number>>()

  /** Take this BEFORE starting a read whose answer will be published. */
  mark(): number {
    return this.sequence
  }

  /** An event published these values of the device. */
  noteLive(deviceKey: string, values: readonly StateValue[]): void {
    this.sequence += 1
    const topics = this.livePublishes.get(deviceKey) ?? new Map<string, number>()
    for (const value of values) topics.set(value.topic, this.sequence)
    this.livePublishes.set(deviceKey, topics)
  }

  /** The values of a read begun at `mark` that an event has since overtaken. */
  supersededSince(
    deviceKey: string,
    mark: number,
    values: readonly StateValue[],
  ): ReadonlySet<StateValue> {
    const topics = this.livePublishes.get(deviceKey)
    return new Set(values.filter((value) => (topics?.get(value.topic) ?? 0) > mark))
  }

  /** Forget the devices that are no longer exported. */
  retain(deviceKeys: ReadonlySet<string>): void {
    for (const deviceKey of [...this.livePublishes.keys()]) {
      if (!deviceKeys.has(deviceKey)) this.livePublishes.delete(deviceKey)
    }
  }
}
