/**
 * Pure hold logic of the climate window watcher: one hold per climate, running
 * while the climate is on AND at least one linked contact is open. It fires ONCE
 * per hold; a new hold needs every contact closed, or the mode off, first.
 *
 * Not-known is neither state (D49, D315): an unreadable mode, or contacts none
 * of which is known open while some are unknown, change nothing.
 */

export interface WatchInput {
  readonly climateId: number
  /** The climate's mode; null when not known. `off` ends the hold. */
  readonly mode: string | null
  /** Contact id → open (true), closed (false) or unknown (null). */
  readonly contacts: ReadonlyMap<number, boolean | null>
  readonly now: number
  readonly minutes: number
}

export type WatchOutput =
  | { readonly kind: 'idle' }
  | { readonly kind: 'holding'; readonly since: number }
  | {
      readonly kind: 'fire'
      readonly openContactIds: readonly number[]
      readonly since: number
    }

/** What survives a restart for one climate. */
export interface HoldState {
  readonly since: number
  readonly fired: boolean
}

const MS_PER_MINUTE = 60_000

export class ClimateWindowWatch {
  private readonly holds = new Map<number, HoldState>()

  /** Seeds a hold persisted before a restart. */
  restore(climateId: number, state: HoldState): void {
    this.holds.set(climateId, state)
  }

  /** Forgets a climate (removed, or no longer linked to anything). */
  clear(climateId: number): void {
    this.holds.delete(climateId)
  }

  stateOf(climateId: number): HoldState | null {
    return this.holds.get(climateId) ?? null
  }

  observe(input: WatchInput): WatchOutput {
    const { climateId, mode, contacts, now, minutes } = input
    const hold = this.holds.get(climateId)
    const openIds = [...contacts].filter(([, open]) => open === true).map(([id]) => id)
    const anyUnknown = [...contacts.values()].some((open) => open === null)

    if (mode === 'off') return this.end(climateId)
    // Unknown mode, or contacts not known to be closed and none known open: keep what is.
    if (mode === null || (openIds.length === 0 && anyUnknown)) return this.keep(hold)
    if (openIds.length === 0) return this.end(climateId)

    const since = hold?.since ?? now
    const fired = hold?.fired ?? false
    if (!fired && now - since >= minutes * MS_PER_MINUTE) {
      this.holds.set(climateId, { since, fired: true })
      return { kind: 'fire', openContactIds: openIds, since }
    }
    if (hold === undefined) this.holds.set(climateId, { since, fired: false })
    return { kind: 'holding', since }
  }

  private keep(hold: HoldState | undefined): WatchOutput {
    return hold === undefined ? { kind: 'idle' } : { kind: 'holding', since: hold.since }
  }

  private end(climateId: number): WatchOutput {
    this.holds.delete(climateId)
    return { kind: 'idle' }
  }
}
