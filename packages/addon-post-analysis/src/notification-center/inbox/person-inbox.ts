/**
 * The person's notification inbox (planning#1426): one durable row per (person, notification).
 *
 * Writes are serialised through one chain (a merge is read-modify-write). Every read that fails
 * THROWS: an unread count that could not be taken is an error, never 0 (D393).
 *
 * @durable the rows live in the `inbox` / `inbox-tombstones` record kinds; nothing is mirrored in
 * memory, every answer is a read of the store.
 */
import type {
  IScopedLogger,
  NcHistoryRecordKind,
  NcOwnHistoryMedia,
  PreparedTransactOp,
  RecordsAccess,
} from '@dominevo/types'
import { RANGE_FLOOR } from '../../durable/query-pages.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import {
  decodeInboxCursor,
  encodeInboxCursor,
  filterFingerprint,
  type InboxFilters,
  type InboxOrder,
} from './inbox-cursor.js'
import {
  foldForSearch,
  INBOX_MAX_PER_PERSON,
  INBOX_RETENTION_MS,
  inboxRecordId,
  inboxRefRecordId,
  inboxTrackPointerId,
  InboxRefSchema,
  InboxRowSchema,
  opaqueInboxId,
  type InboxRow,
} from './inbox-row.js'
import { planInboxQuery } from './inbox-plan.js'

/** A notification that reached a person, as the writer states it. */
export interface InboxDelivery {
  readonly userId: string
  /** `<ruleId>:<dedupRef>`: the outbox id without its target. */
  readonly dedup: string
  readonly createdAt: number
  readonly title: string
  readonly body: string
  readonly kind: NcHistoryRecordKind
  readonly media: readonly NcOwnHistoryMedia[]
  /** The reference of a file this delivery named and that could not be made: it leaves the row. */
  readonly withdrawn?: string
  /** The outbox id (or post id) this delivery came from. */
  readonly source: string
  readonly groupId?: string
  readonly groupName?: string
  readonly deviceId?: number
  readonly priority?: number
  readonly critical?: boolean
  readonly ruleName?: string
  readonly trackId?: string
  /** The `dlv_` references of the delivery (each device it was pushed to has one); resolved for the row's whole life. */
  readonly refs?: readonly string[]
  /** A first-start backfill: the person did not just receive it. */
  readonly asRead?: boolean
}

export interface InboxPageInput extends InboxFilters {
  readonly limit: number
  readonly cursor?: string
  readonly order?: InboxOrder
}
export interface InboxPage {
  readonly rows: readonly InboxRow[]
  readonly nextCursor?: string
}
export interface InboxUnread {
  readonly total: number
  readonly groups: readonly { readonly groupId: string; readonly unread: number }[]
}

export interface NcPersonInboxDeps {
  readonly records: RecordsAccess
  readonly logger: IScopedLogger
  readonly now: () => number
  /** The install's secret behind the row ids (minted once, kept across restarts). */
  readonly idKey: () => Promise<string>
  /** How one page walks the store: rows per read and the most rows one page scans. Specs shrink them. */
  readonly scan?: { readonly page: number; readonly bound: number }
}

/** Rows read from the store per request, and the most one page walks before it answers short. */
const STORE_PAGE = 200
const SCAN_BOUND = 5000
/** A cursor position that re-reads the whole millisecond it names (an id sorts below / above every real one). */
const MS_START_ID = '\u0000'
const MS_END_ID = '\uffff'

function compareRows(a: InboxRow, b: InboxRow, order: InboxOrder): number {
  const byTime = a.createdAt - b.createdAt
  const byId = a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  const asc = byTime !== 0 ? byTime : byId
  return order === 'newest' ? -asc : asc
}

function unionBy<T>(
  first: readonly T[],
  second: readonly T[],
  keyOf: (item: T) => string,
): readonly T[] {
  const seen = new Set(first.map(keyOf))
  return [...first, ...second.filter((item) => !seen.has(keyOf(item)))]
}

export class NcPersonInbox {
  private chain: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: NcPersonInboxDeps) {}

  private get rows() {
    return this.deps.records.kind(ncDurableRecordKinds.inbox)
  }
  private get refs() {
    return this.deps.records.kind(ncDurableRecordKinds['inbox-refs'])
  }
  private get tombstones() {
    return this.deps.records.kind(ncDurableRecordKinds['inbox-tombstones'])
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work, work)
    this.chain = run.catch(() => undefined)
    return run
  }

  private parse(data: unknown, where: string): InboxRow | undefined {
    const parsed = InboxRowSchema.safeParse(data)
    if (parsed.success) return parsed.data
    this.deps.logger.warn('inbox: skipping a malformed row', { meta: { where } })
    return undefined
  }

  // ── Write ──────────────────────────────────────────────────────────

  /** Upsert one delivery. A deleted row stays deleted; read state and the original words are never reset. */
  record(delivery: InboxDelivery): Promise<'written' | 'merged' | 'skipped'> {
    return this.serial(async () => {
      const id = opaqueInboxId(await this.deps.idKey(), delivery.dedup)
      const key = inboxRecordId(delivery.userId, id)
      if ((await this.tombstones.get(key)) !== null) return 'skipped'
      const refs = delivery.refs ?? []
      const held = await this.rows.get(key)
      const existing = held === null ? undefined : this.parse(held.data, key)
      if (existing === undefined) {
        const media = delivery.media
        const text = `${delivery.title}\n${delivery.body}`
        const fresh: InboxRow = {
          userId: delivery.userId,
          id,
          dedup: delivery.dedup,
          createdAt: delivery.createdAt,
          ...(delivery.groupId !== undefined ? { groupId: delivery.groupId } : {}),
          ...(delivery.groupName !== undefined ? { groupName: delivery.groupName } : {}),
          unread: delivery.asRead !== true,
          critical: delivery.critical === true || delivery.priority === 5,
          hasMedia: media.length > 0,
          title: delivery.title,
          body: delivery.body,
          search: foldForSearch(text),
          ...(delivery.deviceId !== undefined ? { deviceId: delivery.deviceId } : {}),
          kind: delivery.kind,
          ...(delivery.priority !== undefined ? { priority: delivery.priority } : {}),
          ...(delivery.ruleName !== undefined ? { ruleName: delivery.ruleName } : {}),
          ...(delivery.trackId !== undefined ? { trackId: delivery.trackId } : {}),
          media: [...media],
          sources: [delivery.source],
          ...(refs.length > 0 ? { refs: [...refs] } : {}),
        }
        await this.rows.put({
          id: key,
          ...(fresh.deviceId !== undefined ? { deviceId: fresh.deviceId } : {}),
          data: fresh,
        })
        await this.putRefs(fresh, refs)
        await this.putTrackPointer(fresh)
        return 'written'
      }
      const media = unionBy(existing.media, delivery.media, (m) => m.ref).filter(
        (m) => m.ref !== delivery.withdrawn,
      )
      const sources = unionBy(existing.sources, [delivery.source], (s) => s)
      const allRefs = unionBy(existing.refs ?? [], refs, (r) => r)
      const keepsGroup = existing.groupId !== undefined || delivery.groupId === undefined
      const critical = existing.critical || delivery.critical === true || delivery.priority === 5
      const merged: InboxRow = {
        ...existing,
        ...(keepsGroup
          ? {}
          : {
              groupId: delivery.groupId,
              ...(delivery.groupName !== undefined ? { groupName: delivery.groupName } : {}),
            }),
        critical,
        hasMedia: media.length > 0,
        media: [...media],
        sources: [...sources],
        ...(allRefs.length > 0 ? { refs: [...allRefs] } : {}),
      }
      // A reference is written only when its record is missing (a lost one is healed here).
      await this.putRefs(merged, allRefs)
      await this.putTrackPointer(merged)
      if (JSON.stringify(merged) === JSON.stringify(existing)) return 'merged'
      await this.rows.put({
        id: key,
        ...(merged.deviceId !== undefined ? { deviceId: merged.deviceId } : {}),
        data: merged,
      })
      return 'merged'
    })
  }

  private async putRefs(row: InboxRow, refs: readonly string[]): Promise<void> {
    for (const ref of refs) {
      const id = inboxRefRecordId(row.userId, ref)
      if ((await this.refs.get(id)) !== null) continue
      await this.refs.put({
        id,
        ...(row.deviceId !== undefined ? { deviceId: row.deviceId } : {}),
        data: { userId: row.userId, id: row.id, createdAt: row.createdAt },
      })
    }
  }

  /** The row is its track's newest unless the pointer already names a newer one (ties: the greater id). */
  private async putTrackPointer(row: InboxRow): Promise<void> {
    if (row.trackId === undefined || row.deviceId === undefined) return
    const id = inboxTrackPointerId(row.userId, row.deviceId, row.trackId)
    const held = await this.refs.get(id)
    const current = held === null ? undefined : InboxRefSchema.safeParse(held.data)
    if (current?.success === true) {
      const { createdAt, id: heldRow } = current.data
      if (heldRow === row.id && createdAt === row.createdAt) return
      if (createdAt > row.createdAt || (createdAt === row.createdAt && heldRow > row.id)) return
    }
    await this.refs.put({
      id,
      deviceId: row.deviceId,
      data: { userId: row.userId, id: row.id, createdAt: row.createdAt },
    })
  }

  // ── Read ───────────────────────────────────────────────────────────

  /** The row id a delivery reference stands for under THIS person; another person's reference is nothing. */
  async rowIdOfRef(userId: string, ref: string): Promise<string | undefined> {
    const key = inboxRefRecordId(userId, ref)
    const held = await this.refs.get(key)
    if (held === null) return undefined
    const parsed = InboxRefSchema.safeParse(held.data)
    return parsed.success && parsed.data.userId === userId ? parsed.data.id : undefined
  }

  async get(userId: string, id: string): Promise<InboxRow | null> {
    const key = inboxRecordId(userId, id)
    const held = await this.rows.get(key)
    return held === null ? null : (this.parse(held.data, key) ?? null)
  }

  /** The rows of a person by dedup reference (the reconcile asks which already exist). */
  async getByDedup(userId: string, dedup: string): Promise<InboxRow | null> {
    return this.get(userId, opaqueInboxId(await this.deps.idKey(), dedup))
  }

  /**
   * The caller's newest row for each named track of one camera: two keyed reads (the pointers, then
   * the rows they name), however many tracks. A track without a row, and a row that is gone, are
   * absent; a read that fails throws.
   */
  async trackTexts(
    userId: string,
    deviceId: number,
    trackIds: readonly string[],
  ): Promise<readonly InboxRow[]> {
    const wanted = [...new Set(trackIds)]
    const pointers = await this.refs.getMany(
      wanted.map((trackId) => inboxTrackPointerId(userId, deviceId, trackId)),
    )
    const rowKeys = pointers.flatMap((held) => {
      const parsed = InboxRefSchema.safeParse(held.data)
      return parsed.success && parsed.data.userId === userId
        ? [inboxRecordId(userId, parsed.data.id)]
        : []
    })
    if (rowKeys.length === 0) return []
    const held = await this.rows.getMany(rowKeys)
    return held.flatMap((record) => {
      const row = this.parse(record.data, record.id)
      return row !== undefined &&
        row.userId === userId &&
        row.deviceId === deviceId &&
        row.trackId !== undefined &&
        wanted.includes(row.trackId)
        ? [row]
        : []
    })
  }

  async page(userId: string, input: InboxPageInput): Promise<InboxPage> {
    const order = input.order ?? 'newest'
    const desc = order === 'newest'
    const fingerprint = filterFingerprint(input, order)
    const decoded =
      input.cursor === undefined ? undefined : decodeInboxCursor(input.cursor, fingerprint, order)
    if (decoded === 'restart') {
      this.deps.logger.info('inbox: a cursor of another format, listing from the top', {
        meta: { userId },
      })
    }
    const position = decoded === 'restart' ? undefined : decoded
    const storePage = this.deps.scan?.page ?? STORE_PAGE
    const scanBound = this.deps.scan?.bound ?? SCAN_BOUND
    const plan = planInboxQuery(input)
    const needle = input.search === undefined ? undefined : foldForSearch(input.search)
    // The position is inclusive: its own millisecond is read again and skipped row by row.
    const gte = Math.max(
      input.since ?? RANGE_FLOOR,
      !desc ? (position?.at ?? RANGE_FLOOR) : RANGE_FLOOR,
    )
    const lte = desc
      ? [input.until, position?.at].filter((v): v is number => v !== undefined)
      : input.until === undefined
        ? []
        : [input.until]
    const where = {
      userId,
      ...plan.equality,
      createdAt: { gte, ...(lte.length > 0 ? { lte: Math.min(...lte) } : {}) },
    }
    const matched: InboxRow[] = []
    let storeCursor: string | undefined
    let scanned = 0
    let exhausted = false
    let hitBound = false
    let lastScanned: InboxRow | undefined
    scan: for (;;) {
      const batch = await this.rows.query({
        where,
        desc,
        limit: storePage,
        ...(storeCursor !== undefined ? { cursor: storeCursor } : {}),
      })
      for (const record of batch.records) {
        const row = this.parse(record.data, record.id)
        scanned += 1
        if (row === undefined) continue
        lastScanned = row
        // Past the boundary millisecond of an over-full page: the group is complete.
        if (matched.length > input.limit && row.createdAt !== matched[input.limit]?.createdAt) {
          break scan
        }
        if (position !== undefined && row.createdAt === position.at) {
          const after = desc ? row.id < position.id : row.id > position.id
          if (!after) continue
        }
        if (!plan.accepts(row, needle)) continue
        matched.push(row)
      }
      if (batch.nextCursor === null) {
        exhausted = true
        break
      }
      storeCursor = batch.nextCursor
      if (scanned >= scanBound) {
        hitBound = true
        break
      }
    }
    const sorted = [...matched].sort((a, b) => compareRows(a, b, order))
    let kept = sorted.slice(0, input.limit)
    let more = sorted.length > input.limit
    if (!more && hitBound && !exhausted) {
      // The scan stopped inside the data: the last millisecond may be incomplete, so it is left to the next page.
      const tail = sorted[sorted.length - 1]
      const complete = sorted.filter((row) => row.createdAt !== tail?.createdAt)
      kept = complete.length > 0 ? complete : sorted
      more = true
      this.deps.logger.warn('inbox: a page scan stopped at its bound, answering short', {
        meta: { userId, scanned },
      })
    }
    const last = kept[kept.length - 1]
    if (last === undefined && hitBound && lastScanned !== undefined) {
      // Nothing matched in a whole scan, yet the data goes on: answer an empty page WITH a cursor
      // from the last row scanned (its whole millisecond is read again), so a search never ends early.
      return {
        rows: [],
        nextCursor: encodeInboxCursor(fingerprint, order, {
          at: lastScanned.createdAt,
          id: desc ? MS_END_ID : MS_START_ID,
        }),
      }
    }
    return {
      rows: kept,
      ...(more && last !== undefined
        ? {
            nextCursor: encodeInboxCursor(fingerprint, order, { at: last.createdAt, id: last.id }),
          }
        : {}),
    }
  }

  /** Unread in total and per group the person is in (a group with nothing unread says 0). */
  async unread(userId: string, groupIds: readonly string[]): Promise<InboxUnread> {
    const total = await this.rows.count({ where: { userId, unread: true } })
    const groups: { groupId: string; unread: number }[] = []
    for (const groupId of groupIds) {
      groups.push({
        groupId,
        unread: await this.rows.count({ where: { userId, groupId, unread: true } }),
      })
    }
    return { total, groups }
  }

  // ── Mark and delete ────────────────────────────────────────────────

  markRead(
    userId: string,
    ids: readonly string[],
    read: boolean,
  ): Promise<{ updated: number; notFound: string[] }> {
    return this.serial(async () => {
      let updated = 0
      const notFound: string[] = []
      for (const id of ids) {
        const key = inboxRecordId(userId, id)
        const held = await this.rows.get(key)
        const row = held === null ? undefined : this.parse(held.data, key)
        if (row === undefined) {
          notFound.push(id)
          continue
        }
        if (row.unread === !read) continue
        await this.rows.patch(key, { unread: !read })
        updated += 1
      }
      return { updated, notFound }
    })
  }

  markGroupRead(userId: string, groupId: string): Promise<{ updated: number; notFound: string[] }> {
    return this.markWhere({ userId, groupId, unread: true })
  }

  markAllRead(userId: string): Promise<{ updated: number; notFound: string[] }> {
    return this.markWhere({ userId, unread: true })
  }

  private markWhere(
    base: Readonly<Record<string, string | boolean>>,
  ): Promise<{ updated: number; notFound: string[] }> {
    return this.serial(async () => {
      const keys: string[] = []
      let cursor: string | undefined
      for (;;) {
        const page = await this.rows.query({
          where: { ...base, createdAt: { gte: RANGE_FLOOR } },
          limit: STORE_PAGE,
          ...(cursor !== undefined ? { cursor } : {}),
        })
        keys.push(...page.records.map((r) => r.id))
        if (page.nextCursor === null) break
        cursor = page.nextCursor
      }
      for (const key of keys) await this.rows.patch(key, { unread: false })
      return { updated: keys.length, notFound: [] }
    })
  }

  remove(userId: string, ids: readonly string[]): Promise<{ deleted: number; notFound: string[] }> {
    return this.serial(async () => {
      let deleted = 0
      const notFound: string[] = []
      for (const id of ids) {
        const key = inboxRecordId(userId, id)
        const held = await this.rows.get(key)
        const row = held === null ? undefined : this.parse(held.data, key)
        if (row === undefined) {
          notFound.push(id)
          continue
        }
        await this.deps.records.transact([
          await this.tombstones.txPut({
            id: key,
            data: { userId, createdAt: row.createdAt },
          }),
          this.rows.txDelete(key),
          ...(row.refs ?? []).map((ref) => this.refs.txDelete(inboxRefRecordId(userId, ref))),
          ...(await this.trackPointerDrop(row)),
        ])
        deleted += 1
      }
      return { deleted, notFound }
    })
  }

  /** The delete of the track pointer, when it names THIS row (an older row's delete leaves the newest's). */
  private async trackPointerDrop(row: InboxRow): Promise<PreparedTransactOp[]> {
    if (row.trackId === undefined || row.deviceId === undefined) return []
    const id = inboxTrackPointerId(row.userId, row.deviceId, row.trackId)
    const held = await this.refs.get(id)
    const parsed = held === null ? undefined : InboxRefSchema.safeParse(held.data)
    return parsed?.success === true && parsed.data.id === row.id ? [this.refs.txDelete(id)] : []
  }

  // ── Retention ──────────────────────────────────────────────────────

  /**
   * Drop what the horizon, the per-person cap or a removed person ends. `knownUsers` absent skips
   * the removed-user pass (a catalog that could not be read must never empty anyone's inbox, D49).
   */
  prune(options?: {
    readonly keepPerPerson?: number
    readonly knownUsers?: ReadonlySet<string>
  }): Promise<{ removed: number }> {
    return this.serial(async () => {
      const keep = options?.keepPerPerson ?? INBOX_MAX_PER_PERSON
      const cutoff = this.deps.now() - INBOX_RETENTION_MS
      const holders = await this.rows.aggregate({ op: 'count', groupBy: 'userId' })
      let removed = 0
      for (const holder of holders) {
        const userId = holder.group
        if (typeof userId !== 'string') continue
        if (
          options?.knownUsers !== undefined &&
          options.knownUsers.size > 0 &&
          !options.knownUsers.has(userId)
        ) {
          removed += await this.rows.deleteWhere({ where: { userId } })
          removed += await this.tombstones.deleteWhere({ where: { userId } })
          await this.refs.deleteWhere({ where: { userId } })
          continue
        }
        removed += await this.rows.deleteWhere({
          where: { userId, createdAt: { lt: cutoff } },
        })
        await this.refs.deleteWhere({ where: { userId, createdAt: { lt: cutoff } } })
        if ((holder.value ?? 0) > keep) removed += await this.pruneOverCap(userId, keep)
      }
      for (const holder of await this.tombstones.aggregate({ op: 'count', groupBy: 'userId' })) {
        if (typeof holder.group !== 'string') continue
        await this.tombstones.deleteWhere({
          where: { userId: holder.group, createdAt: { lt: cutoff } },
        })
      }
      // References of a person with no row left (a delete, a removed device) go with the horizon.
      for (const holder of await this.refs.aggregate({ op: 'count', groupBy: 'userId' })) {
        if (typeof holder.group !== 'string') continue
        await this.refs.deleteWhere({
          where: { userId: holder.group, createdAt: { lt: cutoff } },
        })
      }
      return { removed }
    })
  }

  private async pruneOverCap(userId: string, keep: number): Promise<number> {
    // The time of the keep-th newest row: everything older goes. A tie on that very millisecond
    // stays, so the cap is exceeded by a tie at most and never costs a row it would have kept.
    let seen = 0
    let cursor: string | undefined
    let edgeAt: number | undefined
    for (; edgeAt === undefined; ) {
      const batch = await this.rows.query({
        where: { userId, createdAt: { gte: RANGE_FLOOR } },
        desc: true,
        limit: Math.min(STORE_PAGE, keep - seen),
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const record of batch.records) {
        seen += 1
        const row = this.parse(record.data, record.id)
        if (seen === keep && row !== undefined) edgeAt = row.createdAt
      }
      if (batch.nextCursor === null) break
      cursor = batch.nextCursor
    }
    if (edgeAt === undefined) return 0
    await this.refs.deleteWhere({ where: { userId, createdAt: { lt: edgeAt } } })
    return this.rows.deleteWhere({ where: { userId, createdAt: { lt: edgeAt } } })
  }
}
