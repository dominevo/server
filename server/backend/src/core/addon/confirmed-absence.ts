/**
 * The devices the hub is SURE do not exist (planning#765).
 *
 * The device mirror answers "not known" for a device it does not hold, and that must not look like
 * "gone" (D315). This is the third answer: an id is here only after a read that proves it. The
 * proof is a scoped read that did not return the device and did return one the mirror knows, after
 * the whole fleet was read once. An empty answer alone proves nothing: a store whose collection is
 * not declared yet answers an empty list too (D49). A read that failed never gets here.
 */

/** Ids are request-driven, so the record is bounded; a forgotten id is not known again. */
export const MAX_CONFIRMED_ABSENT = 4096

export class ConfirmedAbsence {
  private readonly absent = new Set<number>()
  /** Ids an event named while a read ran: that read may have started before the change. */
  private readonly named = new Set<number>()
  private everyNamed = false
  private fleetRead = false

  has(deviceId: number): boolean {
    return this.absent.has(deviceId)
  }

  /** An event names a device; `null` = an event that cannot be read, so it may be any. */
  onNamed(deviceId: number | null): void {
    if (deviceId === null) {
      this.everyNamed = true
      this.absent.clear()
      return
    }
    this.named.add(deviceId)
    this.absent.delete(deviceId)
  }

  readStarts(): void {
    this.named.clear()
    this.everyNamed = false
  }

  /** The whole fleet was read. An empty one takes everything back. */
  onFleet(present: Iterable<number>): void {
    const ids = [...present]
    this.fleetRead = ids.length > 0
    if (!this.fleetRead) this.absent.clear()
    for (const id of ids) this.absent.delete(id)
  }

  onPresent(deviceId: number): void {
    this.absent.delete(deviceId)
  }

  /** Whether a missing device can be confirmed at all yet. */
  get ready(): boolean {
    return this.fleetRead
  }

  /** `missing` were asked for in a read that proved it could answer. */
  confirm(missing: Iterable<number>): void {
    if (!this.fleetRead || this.everyNamed) return
    for (const id of missing) {
      if (this.named.has(id)) continue
      this.absent.delete(id)
      this.absent.add(id)
    }
    for (const oldest of this.absent) {
      if (this.absent.size <= MAX_CONFIRMED_ABSENT) return
      this.absent.delete(oldest)
    }
  }
}
