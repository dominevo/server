import { isReadChangeStamp, levelChangeStamp, UNKNOWN_CHANGE_TIME } from '@dominevo/types'
import type { MatterEndpointCap } from './matter-cluster-mapping.js'
import type { CachedAttribute } from './matter-gateway.js'

/**
 * The change stamp of the level caps this addon writes. A Matter attribute carries no change
 * time, so it is decided against the last level known, the one a restart restored included: equal
 * keeps its time, different is a change that happened now (its moment lies between two readings,
 * and the later one is what the alarm hears), and a level with nothing known before it has an
 * unknown time. The rule itself is `levelChangeStamp`.
 *
 * What matter.js kept on disk is not a reading: it is shown with the placeholder stamp `0`, which
 * no consumer takes for a state, until the node confirms or replaces it.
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

export class MatterChangeStamps {
  /**
   * What a restart restored, until the first level of that cap arrives. Registering a cap
   * writes its placeholder over the restored slice, so it has to be remembered here.
   */
  private readonly restored = new Map<MatterEndpointCap, Slice>()

  /** The level a replayed event wrote: shown, but no base for the first reading. */
  private readonly replayed = new Map<MatterEndpointCap, unknown>()

  constructor(private readonly sliceOf: (cap: MatterEndpointCap) => Slice | undefined) {}

  /** Call before the cap is registered. */
  remember(cap: MatterEndpointCap): void {
    const fields = LEVEL_FIELDS.get(cap)
    const slice = this.sliceOf(cap)
    if (fields === undefined || slice === undefined || stampOf(slice, fields) === 0) return
    this.restored.set(cap, slice)
  }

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
    this.restored.delete(cap)
    this.replayed.delete(cap)
    return this.stamped(patch, fields, prior, changedAt)
  }

  /**
   * A level told by a replayed event before the first reading: it has the event's own time or an
   * unknown one, and leaves the restored level for the reading that follows.
   */
  stampReplayed(cap: MatterEndpointCap, patch: Slice, at: number | null): Slice {
    const fields = LEVEL_FIELDS.get(cap)
    if (fields === undefined) return patch
    this.replayed.set(cap, patch[fields.level])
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
    const restored = this.restored.get(cap)
    if (this.replayed.has(cap) && this.replayed.get(cap) === current?.[fields.level])
      return restored
    // A command sent before the first reading is newer than what was restored.
    return restored !== undefined && stampOf(restored, fields) >= stampOf(current, fields)
      ? restored
      : current
  }
}
