import {
  type IDeviceRuntimeState,
  isReadChangeStamp,
  levelChangeStamp,
  UNKNOWN_CHANGE_TIME,
} from '@dominevo/types'
import type { MatterEndpointCap } from './matter-cluster-mapping.js'
import type { CachedAttribute } from './matter-gateway.js'

/**
 * The change stamp of the level caps this addon writes. A Matter attribute carries no change
 * time, so it is decided against the last level known, the one a restart restored included: equal
 * keeps its time, different is a change that happened now (its moment lies between two readings,
 * and the later one is what the alarm hears), and a level with nothing known before it has an
 * unknown time. The rule itself is `levelChangeStamp`.
 *
 * What matter.js kept on disk is not a reading: with no real level known it is shown with the
 * placeholder stamp `0`, which no consumer takes for a state, until the node confirms or replaces
 * it. A slice is persisted whole, so a placeholder never goes over a real level: a second restart
 * would find the placeholder alone, and a change made in between would have no base.
 */

interface LevelFields {
  readonly level: string
  readonly stamp: string
}

const LEVEL_FIELDS: ReadonlyMap<MatterEndpointCap, LevelFields> = new Map([
  ['lock-control', { level: 'state', stamp: 'lastChangedAt' }],
  ['contact', { level: 'entryOpen', stamp: 'lastChangedAt' }],
  ['flood', { level: 'flooded', stamp: 'lastChangedAt' }],
  ['smoke', { level: 'detected', stamp: 'lastChangedAt' }],
  ['carbon-monoxide', { level: 'detected', stamp: 'lastChangedAt' }],
  ['valve', { level: 'state', stamp: 'lastChangedAt' }],
  ['switch', { level: 'on', stamp: 'lastChangedAt' }],
  ['brightness', { level: 'level', stamp: 'lastChangedAt' }],
  // The last RISE: a clear carries no stamp and keeps the one before it.
  ['motion', { level: 'detected', stamp: 'lastDetectedAt' }],
])

type Slice = Readonly<Record<string, unknown>>

function stampOf(slice: Slice | undefined, fields: LevelFields): number {
  const stamp = slice?.[fields.stamp]
  return typeof stamp === 'number' && isReadChangeStamp(stamp) ? stamp : 0
}

/**
 * Write the placeholder of a cap being registered, unless a restart restored a real level: that
 * one stays, with its time, as the base of the first reading.
 */
export function seedLevel(
  state: Pick<IDeviceRuntimeState, 'getCapState' | 'setCapState'>,
  capName: string,
  cold: Slice,
): void {
  const stamp = state.getCapState<Slice>(capName)?.['lastChangedAt']
  if (typeof stamp === 'number' && isReadChangeStamp(stamp)) return
  state.setCapState(capName, cold)
}

/** A level a replayed event wrote: shown, while the first reading is compared with `base`. */
interface ReplayedLevel {
  readonly level: unknown
  readonly base: Slice | undefined
}

export class MatterChangeStamps {
  private readonly replayed = new Map<MatterEndpointCap, ReplayedLevel>()

  constructor(private readonly sliceOf: (cap: MatterEndpointCap) => Slice | undefined) {}

  /** The patch with its change stamp decided, or `null` when the slice must not take it. */
  stamp(
    cap: MatterEndpointCap,
    patch: Readonly<Record<string, unknown>>,
    { changedAt, confirmed }: Pick<CachedAttribute, 'changedAt' | 'confirmed'>,
  ): Readonly<Record<string, unknown>> | null {
    const fields = LEVEL_FIELDS.get(cap)
    if (fields === undefined || !(fields.level in patch)) return patch
    if (!confirmed) return this.unconfirmed(cap, patch, fields)
    const prior = this.priorOf(cap, fields)
    this.replayed.delete(cap)
    return this.stamped(patch, fields, prior, changedAt)
  }

  /**
   * A level told by a replayed event before the first reading: it has the event's own time or an
   * unknown one, and the level before it stays the base of the reading that follows.
   */
  stampReplayed(cap: MatterEndpointCap, patch: Slice, at: number | null): Slice {
    const fields = LEVEL_FIELDS.get(cap)
    if (fields === undefined) return patch
    this.replayed.set(cap, { level: patch[fields.level], base: this.priorOf(cap, fields) })
    return { ...patch, [fields.stamp]: at ?? UNKNOWN_CHANGE_TIME }
  }

  private stamped(
    patch: Slice,
    fields: LevelFields,
    prior: Slice | undefined,
    changedAt: number | null,
  ): Slice {
    if (!(fields.stamp in patch)) return patch
    const { at } = levelChangeStamp({
      sameLevel: prior?.[fields.level] === patch[fields.level],
      priorChangedAt: stampOf(prior, fields),
      ...(fields.stamp === 'lastChangedAt' ? {} : { priorRead: prior !== undefined }),
      changedAt,
      now: Date.now(),
    })
    return { ...patch, [fields.stamp]: at }
  }

  private unconfirmed(cap: MatterEndpointCap, patch: Slice, fields: LevelFields): Slice | null {
    // Motion's stamp is the last rise, not a sign that the level was read: it has no placeholder.
    if (fields.stamp !== 'lastChangedAt') return null
    if (stampOf(this.sliceOf(cap), fields) !== 0) return null
    return { ...patch, [fields.stamp]: 0 }
  }

  private priorOf(cap: MatterEndpointCap, fields: LevelFields): Slice | undefined {
    const current = this.sliceOf(cap)
    const replayed = this.replayed.get(cap)
    // A command sent after the replayed event wrote another level: that one is the base.
    return replayed !== undefined && replayed.level === current?.[fields.level]
      ? replayed.base
      : current
  }
}
