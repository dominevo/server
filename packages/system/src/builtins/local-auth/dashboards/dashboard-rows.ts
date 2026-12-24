/** The reads over the `dashboards` records and their grants (planning#765). No rule lives here. */
import type { RecordKindHandle, ShareGrant, ShareLevel } from '@dominevo/types'
import type { SharingStore } from '../sharing-store.js'
import { type DashboardIndexEntry, indexEntryOf } from './dashboard-index.js'
import type { DashboardBody } from './record-kinds.js'

/** The grants a dashboard is shared through; the sharing store is their only writer. */
export type DashboardShares = Pick<
  SharingStore,
  'grantsFor' | 'grantOf' | 'grantsOfKind' | 'listSharedWithMe' | 'wipeResource'
>

export interface StoredDashboard {
  readonly rev: number
  readonly data: DashboardBody
}

/** A document can be 256 KB, so a page is short. */
const PAGE = 20

export function levelsOf(grants: readonly ShareGrant[]): ReadonlyMap<string, ShareLevel> {
  // A grant without a level is not a dashboard grant anybody could have made: it opens nothing.
  return new Map(grants.flatMap((g) => (g.level === undefined ? [] : [[g.userId, g.level]])))
}

export class DashboardRows {
  constructor(
    private readonly kind: RecordKindHandle<DashboardBody>,
    private readonly shares: DashboardShares,
  ) {}

  get(id: string): Promise<StoredDashboard | null> {
    return this.kind.get(id)
  }

  async many(ids: readonly string[]): Promise<readonly DashboardBody[]> {
    const out: DashboardBody[] = []
    for (let at = 0; at < ids.length; at += PAGE) {
      const rows = await this.kind.getMany(ids.slice(at, at + PAGE))
      out.push(...rows.map((row) => row.data))
    }
    return out
  }

  async all(where?: { readonly ownerUserId: string }): Promise<readonly StoredDashboard[]> {
    const out: StoredDashboard[] = []
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        ...(where !== undefined ? { where } : {}),
        limit: PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      out.push(...page.records)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
  }

  /** `ifRev` 0 = "must not exist"; a write that raced past the read is refused by the engine. */
  async put(data: DashboardBody, ifRev: number): Promise<void> {
    await this.kind.put({ id: data.id, data }, { ifRev })
  }

  delete(id: string): Promise<boolean> {
    return this.kind.delete(id)
  }

  async entry(id: string): Promise<DashboardIndexEntry | null> {
    const row = await this.kind.get(id)
    if (row === null) return null
    return indexEntryOf(row.data, levelsOf(await this.shares.grantsFor('dashboard', id)))
  }

  async entries(): Promise<ReadonlyMap<string, DashboardIndexEntry>> {
    const rows = await this.all()
    const byId = new Map<string, readonly ShareGrant[]>()
    for (const grant of await this.shares.grantsOfKind('dashboard')) {
      const { id } = grant.resource
      byId.set(id, [...(byId.get(id) ?? []), grant])
    }
    return new Map(
      rows.map(({ data }) => [data.id, indexEntryOf(data, levelsOf(byId.get(data.id) ?? []))]),
    )
  }
}
