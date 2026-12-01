/**
 * The addon event kinds the registry declares NOW, mirrored for the system-event
 * intake (planning#855).
 *
 * The intake runs per event and may not await a read (D49), so the answer lives
 * here, in memory, refreshed on the reload tick. A refresh that FAILS (`null`)
 * keeps what is mirrored: a failed read changes nothing. The event path only ever
 * calls {@link NcAddonEventKinds.lookup}.
 */
import type { AddonEventKind, IScopedLogger, ListedAddonEventKind } from '@dominevo/types'
import type { AddonEventLookup } from './event-intake.js'

export interface NcAddonEventKindsDeps {
  readonly logger: IScopedLogger
  /** `null` = the read failed. Absent = nothing is wired: no addon event is ever notified. */
  readonly listAddonEventKinds?: () => Promise<readonly ListedAddonEventKind[] | null>
}

export class NcAddonEventKinds {
  private byId: ReadonlyMap<string, ListedAddonEventKind> = new Map()

  constructor(private readonly deps: NcAddonEventKindsDeps) {}

  /** Re-read the registry. Never throws. */
  async refresh(): Promise<void> {
    if (this.deps.listAddonEventKinds === undefined) return
    try {
      const listed = await this.deps.listAddonEventKinds()
      if (listed === null) return
      this.byId = new Map(listed.map((k) => [k.id, k]))
    } catch (err) {
      this.deps.logger.warn('addon event kinds could not be read; keeping the last answer', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    }
  }

  /** The kind a qualified id names, or undefined when no addon declares it now. */
  get(qualifiedId: string): AddonEventKind | undefined {
    return this.byId.get(qualifiedId)
  }

  /** Bound lookup for the intake; always reads the CURRENT mirror. */
  lookup(): AddonEventLookup {
    return (id) => this.get(id)
  }
}
