/**
 * The durable half of the review sets (planning#1499): one row per set in the `review-sets` records
 * kind and one frame JPEG per set in the media storage. The ROW is written first, not ready, then the
 * frame, then the row again as ready: a crash at any moment leaves a row, so the sweep and the
 * device-removal hook (both delete by row) also remove the frame; a reader sees only a ready set.
 *
 * @durable class=ledger owner=notification-center
 *   write="the first app notification with the correction tools for a (record, camera, subject); an answered box rewrites its row"
 *   retention="24 h after the last registration and the oldest past 500 sets, by this store; deleted with the camera by the device-removal hook"
 */
import { z } from 'zod'
import type { IScopedLogger, RecordKindHandle } from '@dominevo/types'
import type { DurableKindDeps } from '../durable/durable-wiring.js'
import type { DurableLedgerBody } from '../durable/durable-record-body.js'
import { collectRecordPages, RANGE_FLOOR } from '../durable/query-pages.js'
import { KeyedCommitLock } from '../pipeline-analytics/retrain/keyed-commit-lock.js'
import {
  CONTENT_SET_MAX,
  CONTENT_SET_POSTS_MAX,
  type ContentSetRow,
  ContentSetRowSchema,
  type ContentSetState,
  isContentSetId,
  isPostContentId,
} from './content-set.js'
import { ncDurableRecordKinds } from './nc-durable-record-kinds.js'
import type { CountAnswer } from './review-count.js'
import {
  REVIEW_SET_MAX,
  REVIEW_SET_TTL_MS,
  type ReviewAnswered,
  type ReviewSetRow,
  ReviewSetRowSchema,
} from './review-set.js'

/** Where the frames live: the media storage, addressed by set. */
export interface ReviewSetBlobs {
  write(deviceId: number, setId: string, bytes: Buffer): Promise<void>
  read(deviceId: number, setId: string): Promise<Buffer>
  delete(deviceId: number, setId: string): Promise<void>
}

/** Where the frozen notification contents live (planning#1502): the same storage, addressed by content id. */
export interface ContentSetBlobs {
  write(id: string, bytes: Buffer): Promise<void>
  read(id: string): Promise<Buffer>
  delete(id: string): Promise<void>
}

export interface NcReviewSetStoreDeps extends DurableKindDeps {
  readonly logger: IScopedLogger
  readonly blobs: ReviewSetBlobs
  /** Absent on a node that freezes no notification content: `ensureContent` then throws. */
  readonly contentBlobs?: ContentSetBlobs
  readonly now?: () => number
}

/** The kinds of row the table holds, each with a cap of its own. */
type StoredKind = 'review' | 'content' | 'post-content'

const CAPS: Readonly<Record<StoredKind, { readonly most: number; readonly named: string }>> = {
  review: { most: REVIEW_SET_MAX, named: 'review sets' },
  content: { most: CONTENT_SET_MAX, named: 'notification contents' },
  'post-content': { most: CONTENT_SET_POSTS_MAX, named: 'group post contents' },
}

function kindOfId(id: string): StoredKind {
  if (!isContentSetId(id)) return 'review'
  return isPostContentId(id) ? 'post-content' : 'content'
}

/** The one word of a row the trim reads, whichever kind the row is. */
const ReadyMarkSchema = z.object({ ready: z.boolean(), asks: z.boolean().optional() })

/** The most rows one sweep reads. */
const SWEEP_SCAN_LIMIT = 5000

/** What `ensure` did: the row that stands, and whether this call created it. */
export interface EnsuredReviewSet {
  readonly row: ReviewSetRow
  readonly created: boolean
}

export class NcReviewSetStore {
  private readonly rows: RecordKindHandle<DurableLedgerBody>
  private readonly logger: IScopedLogger
  private readonly blobs: ReviewSetBlobs
  private readonly contentBlobs: ContentSetBlobs | undefined
  private readonly now: () => number
  private readonly lock = new KeyedCommitLock<string>()

  constructor(deps: NcReviewSetStoreDeps) {
    this.rows = deps.records.kind(ncDurableRecordKinds['review-sets'])
    this.logger = deps.logger
    this.blobs = deps.blobs
    this.contentBlobs = deps.contentBlobs
    this.now = deps.now ?? ((): number => Date.now())
  }

  /** Run `fn` with the set's lock held: an answer and a creation of one set never interleave. */
  withSet<T>(setId: string, fn: () => Promise<T>): Promise<T> {
    return this.lock.run(setId, fn)
  }

  /**
   * Create the set unless it exists. The first caller writes the row (not ready), the frame, then
   * marks the row ready; a retry over a not-ready row finishes it; every later
   * one (another recipient, a group member, a retry) only extends the expiry and gets the same row.
   * Throws when the write failed: the caller sends without a review reference and says why.
   *
   * `bytes` is `null` for a set with no frame (`ReviewSetRow.noFrame`). When a later notification of
   * the same event has one, the set takes it and its boxes; what was answered of the count stays.
   */
  ensure(built: ReviewSetRow, bytes: Buffer | null): Promise<EnsuredReviewSet> {
    return this.withSet(built.id, async () => {
      const existing = await this.read(built.id)
      if (existing !== null && existing.ready) {
        if (existing.noFrame !== undefined && bytes !== null) {
          return this.takeFrame(existing, built, bytes)
        }
        const expiresAt = Math.max(existing.expiresAt, this.now() + REVIEW_SET_TTL_MS)
        if (expiresAt === existing.expiresAt) return { row: existing, created: false }
        const row = { ...existing, expiresAt }
        await this.write(row)
        return { row, created: false }
      }
      // Not there, or left not-ready by a crash or a failed attempt: (re)write the row first, so
      // whatever happens next a row exists to delete the frame by.
      if (existing === null) {
        await this.write({ ...built, ready: false })
        await this.trimToCap(built.id)
      }
      const ready: ReviewSetRow = { ...built, ready: true }
      try {
        if (bytes !== null) await this.blobs.write(built.deviceId, built.id, bytes)
        await this.write(ready)
      } catch (err) {
        await this.dropLocked(built.id, built.deviceId)
        throw err
      }
      return { row: ready, created: true }
    })
  }

  /** Give a set that had no frame the one that came. A failure leaves the set as it was. */
  private async takeFrame(
    existing: ReviewSetRow,
    built: ReviewSetRow,
    bytes: Buffer,
  ): Promise<EnsuredReviewSet> {
    const answers = existing.count?.answers ?? []
    const row: ReviewSetRow = {
      ...built,
      ...(built.count === undefined ? {} : { count: { ...built.count, answers } }),
      createdAt: existing.createdAt,
      ready: true,
    }
    try {
      await this.blobs.write(built.deviceId, built.id, bytes)
      await this.write(row)
      return { row, created: false }
    } catch (err) {
      this.logger.warn('review set stays without a frame: the one that came could not be stored', {
        tags: { deviceId: existing.deviceId },
        meta: { setId: existing.id, error: String(err) },
      })
      return { row: existing, created: false }
    }
  }

  /**
   * The set, or `null` when there is none or its life is over (the sweep is hourly, so a row can
   * outlive `expiresAt`; a reader never sees it) or it is not ready yet (its frame is still being written). A failed read THROWS: unreadable is not absent.
   */
  async get(setId: string): Promise<ReviewSetRow | null> {
    const row = await this.read(setId)
    return row === null || !row.ready || row.expiresAt <= this.now() ? null : row
  }

  /** The frame of a set. */
  readFrame(row: ReviewSetRow): Promise<Buffer> {
    return this.blobs.read(row.deviceId, row.id)
  }

  /**
   * Keep the frozen content of one delivery (planning#1502), in the order a review set is kept: the
   * row (not ready), the answer's bytes, then the row as ready. A retry of the send finds the first
   * content and only extends its life: what was frozen is never rewritten. Throws when the write
   * failed: the caller sends without a content reference and says why.
   */
  ensureContent(built: ContentSetRow, bytes: Buffer): Promise<ContentSetRow> {
    return this.withSet(built.id, async () => {
      const blobs = this.contentBlobs
      if (blobs === undefined) throw new Error('this node keeps no notification content')
      const existing = await this.readContentRow(built.id)
      if (existing !== null && existing.ready) {
        const expiresAt = Math.max(existing.expiresAt, this.now() + REVIEW_SET_TTL_MS)
        if (expiresAt === existing.expiresAt) return existing
        const row = { ...existing, expiresAt }
        await this.writeContentRow(row)
        return row
      }
      if (existing === null) {
        await this.writeContentRow({ ...built, ready: false })
        await this.trimToCap(built.id)
      }
      const ready: ContentSetRow = { ...built, ready: true }
      try {
        await blobs.write(built.id, bytes)
        await this.writeContentRow(ready)
      } catch (err) {
        await this.dropLocked(built.id, null)
        throw err
      }
      return ready
    })
  }

  /** The content row, or `null` when there is none, its life is over or it is not ready. A failed read THROWS. */
  async getContent(id: string): Promise<ContentSetRow | null> {
    const row = await this.readContentRow(id)
    return row === null || !row.ready || row.expiresAt <= this.now() ? null : row
  }

  /**
   * The content row with WHY there is none, for a reader that must tell "its life is over" from
   * "the hub does not hold it" (planning#1504). A failed read THROWS.
   */
  async contentState(id: string): Promise<ContentSetState> {
    const stored = await this.rows.get(id)
    if (stored === null) return { state: 'absent' }
    const parsed = ContentSetRowSchema.safeParse(stored.data['row'])
    if (!parsed.success) return { state: 'unreadable', why: 'row-does-not-parse' }
    if (parsed.data.expiresAt <= this.now()) return { state: 'expired' }
    if (!parsed.data.ready) return { state: 'unreadable', why: 'not-ready' }
    return { state: 'ready', row: parsed.data }
  }

  /** The stored answer of a content. */
  readContent(row: ContentSetRow): Promise<Buffer> {
    const blobs = this.contentBlobs
    if (blobs === undefined) throw new Error('this node keeps no notification content')
    return blobs.read(row.id)
  }

  /** Record the answer of one box. Call under {@link withSet}; `null` when the set or box is gone. */
  async setAnswered(
    setId: string,
    boxId: string,
    answered: ReviewAnswered,
  ): Promise<ReviewSetRow | null> {
    const row = await this.read(setId)
    if (row === null || !row.boxes.some((b) => b.localId === boxId)) return null
    const next: ReviewSetRow = {
      ...row,
      boxes: row.boxes.map((b) => (b.localId === boxId ? { ...b, answered } : b)),
    }
    await this.write(next)
    return next
  }

  /** Record one person's answer about the count. Call under {@link withSet}; `null` when the set is gone. */
  async setCountAnswer(setId: string, answer: CountAnswer): Promise<ReviewSetRow | null> {
    const row = await this.read(setId)
    if (row?.count === undefined) return null
    const next: ReviewSetRow = {
      ...row,
      count: { ...row.count, answers: [...row.count.answers, answer] },
    }
    await this.write(next)
    return next
  }

  /** Drop expired sets (row, then frame). Returns how many went. */
  async prune(): Promise<number> {
    const { rows } = await collectRecordPages(
      this.rows,
      { where: { expiresAt: { lt: this.now() } } },
      SWEEP_SCAN_LIMIT,
    )
    let removed = 0
    for (const row of rows) {
      if (await this.drop(row.id, row.deviceId)) removed += 1
    }
    return removed
  }

  /** Every set of a deleted camera: the frames first, then the rows. */
  async removeForDevice(deviceId: number): Promise<number> {
    // The table is bounded (each kind by its cap, a not-ready row by the sweep), so every row is
    // read, up to SWEEP_SCAN_LIMIT, and the camera picked here:
    // the engine serves a device filter only with the time order, and these rows carry no `at`.
    const { rows } = await collectRecordPages(
      this.rows,
      { where: { expiresAt: { gte: RANGE_FLOOR } } },
      SWEEP_SCAN_LIMIT,
    )
    let removed = 0
    for (const row of rows) {
      if (row.deviceId !== deviceId) continue
      if (await this.drop(row.id, deviceId)) removed += 1
    }
    return removed
  }

  /**
   * The newest of the kind of `keepId` stay, up to that kind's cap; the rest of that kind go, and
   * say so. The kinds share the table and never push each other out.
   */
  private async trimToCap(keepId: string): Promise<void> {
    const kind = kindOfId(keepId)
    const { most: cap, named: subject } = CAPS[kind]
    const total = await this.rows.count({})
    // All the kinds together are no more than the cap: this kind cannot be over it.
    if (total <= cap) return
    const { rows } = await collectRecordPages(
      this.rows,
      { where: { expiresAt: { gte: RANGE_FLOOR } } },
      total,
    )
    const ofKind = rows.filter((r) => kindOfId(r.id) === kind)
    if (ofKind.length <= cap) return
    // A not-ready row is one being written (or a crash's leftover the sweep takes): it counts
    // above but is never the one dropped, whichever kind it is.
    // A content that asks leaves by age only (the sweep), never by the cap.
    const oldest = ofKind
      .filter((r) => {
        const mark = ReadyMarkSchema.safeParse(r.data['row']).data
        return r.id !== keepId && mark?.ready !== false && mark?.asks !== true
      })
      .slice(0, ofKind.length - cap)
    let dropped = 0
    for (const row of oldest) {
      if (await this.drop(row.id, row.deviceId)) dropped += 1
    }
    if (dropped > 0) {
      this.logger.warn(`${subject} over the cap: the oldest were dropped`, {
        meta: { dropped, cap },
      })
    }
    // Each one names its own reason where it failed; this line says the cap is still exceeded.
    const notRemoved = oldest.length - dropped
    if (notRemoved > 0) {
      this.logger.warn(`${subject} over the cap: the oldest could not be removed`, {
        meta: { notRemoved, cap },
      })
    }
  }

  private drop(setId: string, deviceId: number | null): Promise<boolean> {
    return this.withSet(setId, () => this.dropLocked(setId, deviceId))
  }

  /** The frame or the content (a missing file is not an error) and then the row. Call under {@link withSet}. */
  private async dropLocked(setId: string, deviceId: number | null): Promise<boolean> {
    try {
      if (isContentSetId(setId)) {
        const blobs = this.contentBlobs
        if (blobs === undefined) {
          // Without the store the bytes cannot be removed: the row stays to delete them by.
          this.logger.warn('notification content not removed: this node has no content store', {
            ...(deviceId !== null ? { tags: { deviceId } } : {}),
            meta: { contentId: setId },
          })
          return false
        }
        await blobs.delete(setId)
      } else if (deviceId !== null) await this.blobs.delete(deviceId, setId)
      return await this.rows.delete(setId)
    } catch (err) {
      this.logger.warn('review set not removed', {
        ...(deviceId !== null ? { tags: { deviceId } } : {}),
        meta: { setId, error: String(err) },
      })
      return false
    }
  }

  private async read(setId: string): Promise<ReviewSetRow | null> {
    const stored = await this.rows.get(setId)
    if (stored === null) return null
    const parsed = ReviewSetRowSchema.safeParse(stored.data['row'])
    if (!parsed.success) {
      this.logger.warn('review set row does not parse: treated as absent', {
        meta: { setId },
      })
      return null
    }
    return parsed.data
  }

  private async readContentRow(id: string): Promise<ContentSetRow | null> {
    const stored = await this.rows.get(id)
    if (stored === null) return null
    const parsed = ContentSetRowSchema.safeParse(stored.data['row'])
    if (!parsed.success) {
      this.logger.warn('notification content row does not parse: treated as absent', {
        meta: { contentId: id },
      })
      return null
    }
    return parsed.data
  }

  private async writeContentRow(row: ContentSetRow): Promise<void> {
    await this.rows.put({
      id: row.id,
      ...(row.deviceId > 0 ? { deviceId: row.deviceId } : {}),
      data: { expiresAt: row.expiresAt, createdAt: row.createdAt, row },
    })
  }

  private async write(row: ReviewSetRow): Promise<void> {
    await this.rows.put({
      id: row.id,
      deviceId: row.deviceId,
      data: { expiresAt: row.expiresAt, createdAt: row.createdAt, row },
    })
  }
}
