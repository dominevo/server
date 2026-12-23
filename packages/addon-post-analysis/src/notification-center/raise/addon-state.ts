/**
 * What the hub says about the addon behind a raised notification (planning#1504): its display
 * name, and whether it was removed since.
 *
 * The roster is the only source. An addon is called gone only on a DEFINITE answer: it was listed
 * when it raised, and two fresh reads of the roster in a row both answered without it. A roster
 * that cannot be read, that is empty, or an addon that never appeared on it (the roster does not
 * promise to list every caller) says nothing, and the notification is sent (D49).
 */
import type { IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'

/** One addon as the hub's roster lists it. */
export interface NcAddonRosterEntry {
  readonly id: string
  readonly name: string
}

/** The source of a raise as it is frozen on the row. */
export interface NcRaiseSource {
  /** The roster's name, or the addon id when the roster does not name it. */
  readonly name: string
  /** Whether the roster listed the addon; `null` when the roster could not be read. */
  readonly listed: boolean | null
}

export interface NcRaiseAddonStateDeps {
  readonly logger: IScopedLogger
  readonly listAddons: () => Promise<readonly NcAddonRosterEntry[]>
  readonly now?: () => number
}

/** How long one roster answer serves the name lookup of a raise. */
export const RAISE_ROSTER_TTL_MS = 60_000

interface RosterRead {
  readonly at: number
  readonly byId: ReadonlyMap<string, string>
}

export class NcRaiseAddonState {
  private readonly now: () => number
  private cached: RosterRead | null = null

  constructor(private readonly deps: NcRaiseAddonStateDeps) {
    this.now = deps.now ?? Date.now
  }

  /** The name and the listed state to freeze on a new row. Never throws. */
  async describe(addonId: string): Promise<NcRaiseSource> {
    const roster = await this.read(false)
    if (roster === null) return { name: addonId, listed: null }
    const name = roster.byId.get(addonId)
    return name === undefined ? { name: addonId, listed: false } : { name, listed: true }
  }

  /**
   * Was this addon removed since it raised? `wasListed` is what {@link describe} froze on the row.
   * Only "listed then, and absent from two fresh answers now" is yes.
   */
  async isGone(addonId: string, wasListed: boolean | undefined): Promise<boolean> {
    if (wasListed !== true) return false
    const first = await this.read(true)
    if (first === null || first.byId.has(addonId)) return false
    const second = await this.read(true)
    return second !== null && !second.byId.has(addonId)
  }

  /** One roster answer; `null` when it could not be read or listed nothing. */
  private async read(fresh: boolean): Promise<RosterRead | null> {
    const now = this.now()
    if (!fresh && this.cached !== null && now - this.cached.at < RAISE_ROSTER_TTL_MS) {
      return this.cached
    }
    try {
      const entries = await this.deps.listAddons()
      // An empty roster is a hub that has not answered yet, never "every addon was removed".
      if (entries.length === 0) return null
      const read: RosterRead = {
        at: now,
        byId: new Map(entries.map((entry) => [entry.id, entry.name])),
      }
      this.cached = read
      return read
    } catch (err) {
      this.deps.logger.warn('the addon roster could not be read: a raised row keeps its source', {
        meta: { error: errMsg(err) },
      })
      return null
    }
  }
}
