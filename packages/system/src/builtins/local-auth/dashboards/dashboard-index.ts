/**
 * Who may open which dashboard, and what each one opens on a device, in memory (planning#765).
 *
 * `authorize` is synchronous, so the access a dashboard derives will be answered from here. The
 * index is built from the store at start and re-read after each write of a dashboard or a grant.
 * Until it is loaded every answer is "no". It holds only what the documents and grants SAY: the
 * owner's own reach is never kept here, it must be asked live by whoever derives access.
 */
import {
  type DashboardAccess,
  type DashboardContent,
  type DashboardDeviceUse,
  devicesOfDashboard,
  type ShareLevel,
} from '@dominevo/types'

export interface DashboardIndexEntry {
  readonly ownerUserId: string
  /** `userId → level`. */
  readonly grants: ReadonlyMap<string, ShareLevel>
  readonly uses: ReadonlyMap<number, DashboardDeviceUse>
}

/** One dashboard through which a person is offered a device. */
export interface DashboardDeviceOffer {
  readonly dashboardId: string
  /** Whose live reach caps `use`. */
  readonly ownerUserId: string
  readonly access: DashboardAccess
  readonly use: DashboardDeviceUse
}

export function indexEntryOf(
  row: { readonly ownerUserId: string; readonly content: DashboardContent },
  grants: ReadonlyMap<string, ShareLevel>,
): DashboardIndexEntry {
  return { ownerUserId: row.ownerUserId, grants, uses: devicesOfDashboard(row.content) }
}

function accessIn(entry: DashboardIndexEntry, userId: string): DashboardAccess | null {
  return entry.ownerUserId === userId ? 'owner' : (entry.grants.get(userId) ?? null)
}

export class DashboardIndex {
  private entries: ReadonlyMap<string, DashboardIndexEntry> | null = null

  get loaded(): boolean {
    return this.entries !== null
  }

  load(entries: ReadonlyMap<string, DashboardIndexEntry>): void {
    this.entries = new Map(entries)
  }

  /** Back to "not loaded": every answer is no. */
  clear(): void {
    this.entries = null
  }

  /** `null` = the dashboard is gone, or could not be read again. Nothing before the first load. */
  set(id: string, entry: DashboardIndexEntry | null): void {
    if (this.entries === null) return
    const others = [...this.entries].filter(([known]) => known !== id)
    this.entries = new Map(entry === null ? others : [...others, [id, entry]])
  }

  /** What the owner or a grant gives this person. An administrator's reach is not known here. */
  accessOf(userId: string, dashboardId: string): DashboardAccess | null {
    const entry = this.entries?.get(dashboardId)
    return entry === undefined ? null : accessIn(entry, userId)
  }

  /** Every dashboard this person may open that names the device, with what its widgets open on it. */
  offersOf(userId: string, deviceId: number): readonly DashboardDeviceOffer[] {
    return [...(this.entries ?? [])].flatMap(([dashboardId, entry]) => {
      const use = entry.uses.get(deviceId)
      const access = use === undefined ? null : accessIn(entry, userId)
      return use === undefined || access === null
        ? []
        : [{ dashboardId, ownerUserId: entry.ownerUserId, access, use }]
    })
  }
}
