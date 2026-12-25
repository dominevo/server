/**
 * Who may open which dashboard, and what each one opens on a device, in memory (planning#765).
 *
 * `authorize` is synchronous, so the access a dashboard derives will be answered from here. The
 * index is built from the store at start and re-read after each write of a dashboard or a grant.
 * Until it is loaded every answer is "no". The lists and the device lookups are answered from here
 * too, so that no document is opened for them: they ask for a `whole` index first. It holds only what the documents and grants SAY: the
 * owner's own reach is never kept here, it must be asked live by whoever derives access.
 */
import {
  type DashboardAccess,
  type DashboardDeviceUse,
  type DashboardSummary,
  devicesOfDashboard,
  devicesOnlyRead,
  type ShareLevel,
} from '@dominevo/types'
import type { DashboardBody } from './record-kinds.js'

/** What a list says of a dashboard, whoever asks. */
export type DashboardHeading = Omit<DashboardSummary, 'access'>

export interface DashboardIndexEntry {
  readonly heading: DashboardHeading
  /** `userId → level`. */
  readonly grants: ReadonlyMap<string, ShareLevel>
  /** What it opens. */
  readonly uses: ReadonlyMap<number, DashboardDeviceUse>
  /** Every device it names, also one that is only read, by a condition or a computed value. */
  readonly named: ReadonlySet<number>
}

/** One dashboard through which a person is offered a device. */
export interface DashboardDeviceOffer {
  readonly dashboardId: string
  /** Whose live reach caps `use`. */
  readonly ownerUserId: string
  readonly access: DashboardAccess
  readonly use: DashboardDeviceUse
}

function headingOf(row: DashboardBody): DashboardHeading {
  const { title, icon, pages } = row.content
  return {
    id: row.id,
    title,
    ...(icon !== undefined ? { icon } : {}),
    ownerUserId: row.ownerUserId,
    revision: row.revision,
    updatedAt: row.updatedAt,
    pages: pages.map((page) => ({
      id: page.id,
      title: page.title,
      ...(page.icon !== undefined ? { icon: page.icon } : {}),
    })),
  }
}

export function indexEntryOf(
  row: DashboardBody,
  grants: ReadonlyMap<string, ShareLevel>,
): DashboardIndexEntry {
  const uses = devicesOfDashboard(row.content)
  const named = new Set([...uses.keys(), ...devicesOnlyRead(row.content)])
  return { heading: headingOf(row), grants, uses, named }
}

function accessIn(entry: DashboardIndexEntry, userId: string): DashboardAccess | null {
  return entry.heading.ownerUserId === userId ? 'owner' : (entry.grants.get(userId) ?? null)
}

export class DashboardIndex {
  private entries: ReadonlyMap<string, DashboardIndexEntry> | null = null
  private lost: ReadonlySet<string> = new Set()

  get loaded(): boolean {
    return this.entries !== null
  }

  /** Loaded, and every dashboard could be read. Otherwise "not here" does not mean "is not". */
  get whole(): boolean {
    return this.loaded && this.lost.size === 0
  }

  /** The dashboards that could not be read again. */
  get unread(): readonly string[] {
    return [...this.lost]
  }

  load(entries: ReadonlyMap<string, DashboardIndexEntry>): void {
    this.entries = new Map(entries)
    this.lost = new Set()
  }

  /** Back to "not loaded": every answer is no. */
  clear(): void {
    this.entries = null
    this.lost = new Set()
  }

  /** A dashboard that could not be read again: it opens nothing, and the index is not whole. */
  lose(id: string): void {
    this.set(id, null)
    if (this.loaded) this.lost = new Set([...this.lost, id])
  }

  /** `null` = the dashboard is gone. Nothing before the first load. */
  set(id: string, entry: DashboardIndexEntry | null): void {
    if (this.entries === null) return
    this.lost = new Set([...this.lost].filter((known) => known !== id))
    const others = [...this.entries].filter(([known]) => known !== id)
    this.entries = new Map(entry === null ? others : [...others, [id, entry]])
  }

  /** What the owner or a grant gives this person. An administrator's reach is not known here. */
  accessOf(userId: string, dashboardId: string): DashboardAccess | null {
    const entry = this.entries?.get(dashboardId)
    return entry === undefined ? null : accessIn(entry, userId)
  }

  /** Every dashboard, as a list says it. */
  headings(): readonly DashboardHeading[] {
    return [...(this.entries ?? new Map<string, DashboardIndexEntry>()).values()].map(
      (entry) => entry.heading,
    )
  }

  /** The dashboards somebody owns, with how many people each is shared with. */
  ownedBy(userId: string): readonly { readonly id: string; readonly sharedWith: number }[] {
    return [...(this.entries ?? [])].flatMap(([id, entry]) =>
      entry.heading.ownerUserId === userId ? [{ id, sharedWith: entry.grants.size }] : [],
    )
  }

  /** The dashboards that name a device, also one they only read. */
  naming(deviceId: number): readonly DashboardHeading[] {
    return [...(this.entries ?? [])].flatMap(([, entry]) =>
      entry.named.has(deviceId) ? [entry.heading] : [],
    )
  }

  /** How many dashboards name each device. */
  deviceCounts(): ReadonlyMap<number, number> {
    const counts = new Map<number, number>()
    for (const [, entry] of this.entries ?? []) {
      for (const id of entry.named) counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    return counts
  }

  /** Every dashboard this person may open that names the device, with what its widgets open on it. */
  offersOf(userId: string, deviceId: number): readonly DashboardDeviceOffer[] {
    return [...(this.entries ?? [])].flatMap(([dashboardId, entry]) => {
      const use = entry.uses.get(deviceId)
      const access = use === undefined ? null : accessIn(entry, userId)
      return use === undefined || access === null
        ? []
        : [{ dashboardId, ownerUserId: entry.heading.ownerUserId, access, use }]
    })
  }
}
