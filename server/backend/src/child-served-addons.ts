/**
 * Which addons a forked child said it hosts, once its addons had started.
 *
 * A fork that returned proves a process exists, not that an addon runs in it:
 * the child initialises its members afterwards and can leave before any of them
 * is up. The one statement that an addon is served comes from the child, in the
 * register frame it sends after every `initialize()` returned, which names the
 * members that started. Both roles keep that statement here, per connection, so
 * a child that was replaced or went away is never credited with what its
 * predecessor said.
 */

/** What one connection of a child described. */
interface DescribedChild {
  readonly incarnation: number
  readonly addonIds: ReadonlySet<string>
}

export class ChildServedAddons {
  private readonly described = new Map<string, DescribedChild>()

  /**
   * Record the members a child named in a post-init register frame. True when
   * the frame says something new: another connection, or other members.
   */
  note(childId: string, incarnation: number, addonIds: readonly string[]): boolean {
    const before = this.described.get(childId)
    const next = new Set(addonIds)
    const same =
      before !== undefined &&
      before.incarnation === incarnation &&
      before.addonIds.size === next.size &&
      addonIds.every((id) => before.addonIds.has(id))
    if (same) return false
    this.described.set(childId, { incarnation, addonIds: next })
    return true
  }

  /** A connection closed: what it described is gone, unless a newer one already replaced it. */
  forget(childId: string, incarnation: number): void {
    if (this.described.get(childId)?.incarnation === incarnation) this.described.delete(childId)
  }

  /**
   * Does `childId` host `addonId` right now? `liveIncarnation` is the connection
   * the child is on at this moment (`null`: not connected); a caller that is
   * told of every closed connection (`forget`) leaves it out.
   */
  serves(childId: string, addonId: string, liveIncarnation?: number | null): boolean {
    const described = this.described.get(childId)
    if (described === undefined || !described.addonIds.has(addonId)) return false
    return liveIncarnation === undefined || described.incarnation === liveIncarnation
  }
}
