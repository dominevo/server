/**
 * NcArtifactIndex — the browsable index behind the viewer's Artifact API
 * (task #36).
 *
 * ## What it is for
 *
 * Until now a notification artefact existed only as a SIGNED ONE-SHOT LINK: the
 * dispatcher minted it, a notifier backend fetched it, and after 24 h it was
 * gone with nothing left to say it had ever existed. The operator's ask was the
 * opposite of that — *"li voglio usare sulla app viewer"* [I want to use them on the viewer app]: an artefact should be
 * something you can scroll back through, filter by camera and by rule, and open
 * again days later.
 *
 * So this is a ROW PER RETAINED ARTEFACT, and nothing else. The bytes stay
 * exactly where they already were — on {@link NcArtifactStore}'s retained shelf,
 * under the same three bounds — and this table only records what a list needs to
 * render and what a reader needs to resolve. Two stores, one truth: `expiresAt`
 * here is derived from the SHELF's age bound, so the index can never promise
 * bytes the shelf has already swept.
 *
 * ## Deliberate limits, stated rather than discovered
 *
 * - **`deviceId` is the PRIMARY camera, and it is the filter authority.** A
 *   digest mosaic spans cameras; it is filed under the rule's first camera
 *   exactly as its outbox row already is (`summary-delivery.ts`), and its full
 *   camera list rides in the record for DISPLAY. A camera filter therefore
 *   answers "artefacts filed under this camera", not "artefacts this camera
 *   appears in" — the second question is what the `ruleId` filter is for. The
 *   alternative (one row per camera per artefact) makes a cross-camera digest
 *   appear N times in one list, which is worse.
 * - **`ownerUserId` is stored as `''` for a global artefact**, not as NULL, so
 *   visibility is one comparison: `'' | userId`.
 * - **The pictures of a personal rule under a service condition are told to the readers of its
 *   deliveries** (planning#1662, D1301): its owner and whoever received them, administrators
 *   included. The row carries both; one filed before the rule had its condition is judged by the
 *   rule it names. To anybody else the row is not there: in no page, no total, by no id.
 * - **A list reads the capture window whole, newest first, then filters.** The
 *   index is a mirror of the retained shelf (2000 rows by default), and the
 *   records door serves one equality prefix plus one range per statement — kind,
 *   camera, owner, rule AND two time bounds are not one index. The window is
 *   read to the end (bounded by {@link NC_ARTIFACT_PRUNE_SCAN_LIMIT}) and the
 *   predicates applied before `offset`/`limit`, so a filter never costs a slot
 *   of the page and `total` is exact.
 * - **The index is not the notifier's authority.** A row that fails to write
 *   never costs a notification: indexing is best-effort and logged, and the
 *   signed link is minted regardless.
 */

import type { IScopedLogger, RecordKindHandle } from '@dominevo/types'
import { ARTIFACT_ID_PATTERN } from '@dominevo/types'
import { z } from 'zod'
import type { DurableLedgerBody } from '../durable/durable-record-body.js'
import type { DurableKindDeps } from '../durable/durable-wiring.js'
import { collectRecordPages } from '../durable/query-pages.js'
import { ncDurableRecordKinds } from './nc-durable-record-kinds.js'
import { mayReadDelivery, ownerNow, type RuleById } from './readable-history.js'

/**
 * @durable class=ledger owner=notification-center database=events
 *   write="one row per RETAINED artefact, written once at publish; expiresAt patched never"
 *   retention="pruned by NcArtifactStore's shelf bounds (14 d / 2000 rows / 2 GiB) — the index row falls with its bytes, on the producer node only (see prune(null) gate)"
 */
export const NC_ARTIFACTS_COLLECTION = 'notification-center:artifacts'

/**
 * `expiresAt` for a row the operator asked to keep forever (shelf window 0).
 *
 * A sentinel and not a nullable column on purpose. `expiresAt` is `NOT NULL`
 * and carries `idx_nc_artifacts_expires`; every reader asks `expiresAt <= now`.
 * Making it nullable would mean touching the column, the index and each of
 * those comparisons — and a `NULL` silently loses every one of them, because
 * `NULL <= now` is not false, it is unknown. A date no clock will reach keeps
 * one code path and one index, and it reads as the decision it is.
 */
const NEVER_EXPIRES = Number.MAX_SAFE_INTEGER

/**
 * What an artefact IS. The schema lives in the ADDON, not in `packages/types`,
 * for the same reason the summary rule's does: it ships on `dominevo deploy`
 * and never waits for a framework train.
 *
 * TWO groups:
 *  - **Gallery tiles** — what the operator browses (timelapse, gif, mp4, mosaic).
 *  - **Posters** — companion stills (`timelapse-preview`, `event-still`). They
 *    exist so a video/gif tile can name its thumbnail via `posterArtifactId`.
 *    They are not a filter chip and they are omitted from an unfiltered list.
 */
export const NC_GALLERY_ARTIFACT_KINDS = [
  'timelapse',
  'event-gif',
  'event-clip',
  'summary-mosaic',
] as const
/**
 * `event-audio` is filed here, not among the gallery tiles: an event's audio is
 * a companion of its clip (planning#1172) that a notifier fetches by signed URL,
 * never a card an operator browses, and it is not an image.
 */
export const NC_POSTER_ARTIFACT_KINDS = ['timelapse-preview', 'event-still', 'event-audio'] as const
export const NC_ARTIFACT_KINDS = [
  ...NC_GALLERY_ARTIFACT_KINDS,
  ...NC_POSTER_ARTIFACT_KINDS,
] as const
export const NcArtifactKindSchema = z.enum(NC_ARTIFACT_KINDS)
export type NcArtifactKind = z.infer<typeof NcArtifactKindSchema>

/** Kind a notification attachment is filed under in the gallery. */
export function artifactKindForMediaType(
  mediaType: 'image' | 'gif' | 'video' | 'audio',
): 'event-still' | 'event-gif' | 'event-clip' | 'event-audio' {
  if (mediaType === 'audio') return 'event-audio'
  if (mediaType === 'gif') return 'event-gif'
  if (mediaType === 'video') return 'event-clip'
  return 'event-still'
}

/**
 * How the viewer should DRAW it. Derived from the mime once, here, so no client
 * has to carry a mime table — and so a GIF that degraded to a JPEG is drawn as
 * the JPEG it actually is.
 */
export const NcArtifactMediaTypeSchema = z.enum(['image', 'gif', 'video', 'audio'])
export type NcArtifactMediaType = z.infer<typeof NcArtifactMediaTypeSchema>

export const NcArtifactRecordSchema = z.object({
  /** The `NcArtifactStore` id — the same id the bytes route resolves. */
  id: z.string().min(1),
  kind: NcArtifactKindSchema,
  mediaType: NcArtifactMediaTypeSchema,
  mime: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  /** When the artefact was PRODUCED. */
  createdAt: z.number().int(),
  /** What the content is ABOUT (window end / event time). The sort key: a
   *  timelapse rendered at 06:05 is about the night before, and a list ordered
   *  by production time puts it in the wrong morning. */
  capturedAt: z.number().int(),
  /** After this the bytes are gone. Derived from the retained shelf's own age
   *  bound — never a second retention policy. */
  expiresAt: z.number().int(),
  /** The camera the artefact is FILED under. Null only if it belongs to none. */
  deviceId: z.number().int().nullable(),
  /** Every camera the artefact covers, for display. */
  deviceIds: z.array(z.number().int()),
  ruleId: z.string().optional(),
  ruleName: z.string().optional(),
  title: z.string().optional(),
  /** A companion still for a video artefact (a timelapse's preview frame) —
   *  what a list renders as the thumbnail. */
  posterArtifactId: z.string().optional(),
  /** RELATIVE hub path of the authenticated bytes route. Relative on purpose:
   *  the viewer already holds the hub origin it is authenticated against, and
   *  only the SIGNED plane needs to guess which host a stranger can reach. */
  downloadPath: z.string().min(1),
})
export type NcArtifactRecord = z.infer<typeof NcArtifactRecordSchema>

/** When the body of a reserved id is expected, and when it is no longer waited for (epoch ms). */
export const NcArtifactMakingSchema = z.object({
  readyAtMs: z.number().int(),
  giveUpAtMs: z.number().int(),
})
export type NcArtifactMaking = z.infer<typeof NcArtifactMakingSchema>

/** A reserved id: its window, and whose the row will be once its body is filed. */
export interface NcArtifactHold
  extends NcArtifactMaking,
    Pick<NcArtifactIndexInput, 'id' | 'ruleId' | 'ownerUserId' | 'gateOwner' | 'readerUserIds'> {}

/** What a producer supplies. Everything else is derived or stamped here. */
export interface NcArtifactIndexInput {
  readonly id: string
  readonly kind: NcArtifactKind
  readonly mime: string
  readonly sizeBytes: number
  readonly capturedAt: number
  readonly deviceId: number | null
  readonly deviceIds: readonly number[]
  readonly ruleId?: string
  readonly ruleName?: string
  readonly title?: string
  readonly posterArtifactId?: string
  /** Absent ⇒ a GLOBAL artefact, visible to every authenticated caller. */
  readonly ownerUserId?: string
  /** `NcOutboxPayload.gateOwner` of the delivery. Absent: the rule, as it is now, is asked. */
  readonly gateOwner?: string
  /** Who received the delivery, and the rule's owner. */
  readonly readerUserIds?: readonly string[]
  /** The hub-store owner record the body is committed under; releasing it deletes the body. */
  readonly ownerRecordId: string
}

/**
 * What a PRODUCER knows about the artefact it is about to publish. The three
 * missing members (`id`, `mime`, `sizeBytes`) are answers only the store has,
 * so a producer cannot get them wrong.
 */
export type NcArtifactPublishMeta = Omit<
  NcArtifactIndexInput,
  'id' | 'mime' | 'sizeBytes' | 'ownerRecordId' | 'readerUserIds'
> & {
  /**
   * The users who may read the body in the hub store: the delivery's recipients plus the rule's
   * owner. Never `signed-in`: a notification picture is not for every device credential. Empty
   * means administrators only.
   */
  readonly readerUserIds?: readonly string[]
  /**
   * The rule's target ids, for a producer that publishes before any delivery exists (a timelapse,
   * a digest mosaic, a device report). The plane turns them into the recipients' owners; ignored
   * when `readerUserIds` is given.
   */
  readonly targetIds?: readonly string[]
}

export const NcArtifactQuerySchema = z.object({
  kinds: z.array(NcArtifactKindSchema).optional(),
  deviceIds: z.array(z.number().int()).optional(),
  ruleId: z.string().optional(),
  /** Inclusive `capturedAt` window. */
  fromMs: z.number().int().optional(),
  toMs: z.number().int().optional(),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0),
})
export type NcArtifactQuery = z.infer<typeof NcArtifactQuerySchema>

/** Who is asking. Resolved server-side by the bridge action, never trusted
 *  from the input blob. */
export interface NcArtifactViewer {
  readonly userId: string
  readonly isAdmin: boolean
}

export interface NcArtifactPage {
  readonly artifacts: readonly NcArtifactRecord[]
  readonly total: number
  readonly hasMore: boolean
}

/** Lower bound of an open capture window. */
const TIME_MIN = -8_640_000_000_000_000

/** Ids per `deleteMany` — under the records batch bound. */
const ORPHAN_DELETE_BATCH = 500

/** Prune scan ceiling — the index is bounded by the shelf it mirrors (2000
 *  entries by default), so this only has to be comfortably above it. */
const NC_ARTIFACT_PRUNE_SCAN_LIMIT = 20_000

/** `image/gif` → `gif`. Keyed on what the bytes ARE, never on what was asked
 *  for: a GIF that degraded to a still must be drawn as a still. */
export function mediaTypeForMime(mime: string): NcArtifactMediaType {
  if (mime === 'image/gif') return 'gif'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return 'image'
}

/** The relative hub path an authenticated client fetches the bytes from: the hub store's own route. */
export function artifactDownloadPath(artifactId: string): string {
  return `/addon/artifacts/a/${artifactId}`
}

export interface NcArtifactIndexDeps extends DurableKindDeps {
  readonly logger: IScopedLogger
  /**
   * Frees the hub-store bodies of one owner record (`setOwned(owner, [])`). True when they are gone
   * or never existed; false when the hub could not be asked, so the row is kept and retried.
   */
  readonly release: (ownerRecordId: string) => Promise<boolean>
  /** How long the retained shelf keeps bytes — the ONE retention authority. */
  readonly retentionMs: number | null
  /** The stored rule: whose the pictures it filed are. */
  readonly ruleOf: RuleById
  readonly now?: () => number
}

/** Whose a row is, as it is filed. */
interface RowOwnership
  extends Pick<NcArtifactIndexInput, 'ownerUserId' | 'ownerRecordId' | 'readerUserIds'> {
  readonly gateOwner: string | undefined
}

/** A row by its id: the record, and what of it says whose it is. */
interface StoredArtifact {
  readonly data: Readonly<Record<string, unknown>>
  readonly record: NcArtifactRecord
  readonly ownerUserId: string
  readonly ownerRecordId: string
}

export class NcArtifactIndex {
  /** The `artifacts` records kind (events.db). */
  private readonly rows: RecordKindHandle<DurableLedgerBody>
  private readonly logger: IScopedLogger
  private readonly release: (ownerRecordId: string) => Promise<boolean>
  private readonly retentionMs: number | null
  private readonly ruleOf: RuleById
  private readonly now: () => number
  /**
   * The ids promised to a phone before their body exists. In memory only: whoever makes the body
   * lives in this process, so after a restart nobody is making it and the answer is "not there".
   */
  private readonly holds = new Map<string, NcArtifactHold>()

  constructor(deps: NcArtifactIndexDeps) {
    this.rows = deps.records.kind(ncDurableRecordKinds.artifacts)
    this.logger = deps.logger
    this.release = deps.release
    this.retentionMs = deps.retentionMs
    this.ruleOf = deps.ruleOf
    this.now = deps.now ?? ((): number => Date.now())
  }

  /**
   * Record one retained artefact. Returns the row as the viewer will see it, or
   * null when the write failed — and a failure is LOGGED, per camera: an
   * artefact silently absent from the index reads to an operator as an artefact
   * that was never produced.
   */
  async record(input: NcArtifactIndexInput): Promise<NcArtifactRecord | null> {
    const createdAt = this.now()
    const record = NcArtifactRecordSchema.parse({
      id: input.id,
      kind: input.kind,
      mediaType: mediaTypeForMime(input.mime),
      mime: input.mime,
      sizeBytes: input.sizeBytes,
      createdAt,
      capturedAt: input.capturedAt,
      expiresAt: this.retentionMs === null ? NEVER_EXPIRES : createdAt + this.retentionMs,
      deviceId: input.deviceId,
      deviceIds: [...input.deviceIds],
      ...(input.ruleId !== undefined ? { ruleId: input.ruleId } : {}),
      ...(input.ruleName !== undefined ? { ruleName: input.ruleName } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.posterArtifactId !== undefined ? { posterArtifactId: input.posterArtifactId } : {}),
      downloadPath: artifactDownloadPath(input.id),
    })
    try {
      await this.rows.put({
        id: record.id,
        ...(record.deviceId !== null ? { deviceId: record.deviceId } : {}),
        data: artifactRowBody(record, {
          ...input,
          gateOwner: input.gateOwner ?? ownerNow(input.ruleId ?? '', this.ruleOf),
        }),
      })
      this.letGo(record.id)
      return record
    } catch (err) {
      this.logger.warn('artifact not indexed — it will not appear in the viewer', {
        ...(record.deviceId !== null ? { tags: { deviceId: record.deviceId } } : {}),
        meta: { artifactId: record.id, kind: record.kind, error: String(err) },
      })
      return null
    }
  }

  /**
   * One page, newest `capturedAt` first.
   *
   * Expiry is a PREDICATE, not a post-filter: a row whose bytes the shelf has
   * already swept must not consume a slot of the page the caller asked for.
   */
  async list(query: NcArtifactQuery, viewer: NcArtifactViewer): Promise<NcArtifactPage> {
    try {
      const { rows, truncated } = await collectRecordPages(
        this.rows,
        {
          where: {
            capturedAt: {
              gte: query.fromMs ?? TIME_MIN,
              ...(query.toMs !== undefined ? { lte: query.toMs } : {}),
            },
          },
          desc: true,
        },
        NC_ARTIFACT_PRUNE_SCAN_LIMIT,
      )
      if (truncated) {
        this.logger.warn('artifact list read hit its scan bound — older rows were not considered', {
          meta: { limit: NC_ARTIFACT_PRUNE_SCAN_LIMIT },
        })
      }
      const keep = this.predicate(query, viewer)
      const matching = this.parseRows(rows.filter((r) => keep(r.data)))
      const artifacts = matching.slice(query.offset, query.offset + query.limit)
      return {
        artifacts,
        total: matching.length,
        hasMore: query.offset + artifacts.length < matching.length,
      }
    } catch (err) {
      this.logger.warn('artifact index query failed', { meta: { error: String(err) } })
      return { artifacts: [], total: 0, hasMore: false }
    }
  }

  /**
   * One artefact by id, or null when it does not exist, has expired, or belongs
   * to another user. All three answer the same way ON PURPOSE — a surface that
   * distinguishes "not yours" from "not there" tells a caller what other people
   * own.
   */
  async get(artifactId: string, viewer: NcArtifactViewer): Promise<NcArtifactRecord | null> {
    const row = await this.readRow(artifactId)
    if (row === null) return null
    if (row.record.expiresAt <= this.now()) return null
    return this.mayRead(row.data, viewer) ? row.record : null
  }

  /** Promise an id whose body is still being made; {@link record} or {@link letGo} ends it. */
  hold(hold: NcArtifactHold): void {
    const now = this.now()
    for (const [id, { giveUpAtMs }] of this.holds) if (giveUpAtMs <= now) this.holds.delete(id)
    this.holds.set(hold.id, hold)
  }

  /** The body of a promised id will not come. */
  letGo(artifactId: string): void {
    this.holds.delete(artifactId)
  }

  /**
   * When the body of a promised id is expected, for a caller who could read it once filed. Null for
   * an id nobody promised, one given up and one the caller may not read, alike ({@link get}).
   */
  making(artifactId: string, viewer: NcArtifactViewer): NcArtifactMaking | null {
    const hold = this.holds.get(artifactId)
    if (hold === undefined || hold.giveUpAtMs <= this.now()) return null
    if (!this.mayRead({ ...hold }, viewer)) return null
    return { readyAtMs: hold.readyAtMs, giveUpAtMs: hold.giveUpAtMs }
  }

  /**
   * Drop one artefact's ROW, and its poster's with it.
   *
   * Two rules, and both differ from {@link get}:
   *
   *  - **ownership, not visibility.** A GLOBAL artefact is visible to everyone
   *    and removable only by an admin. Seeing a digest the hub produced for the
   *    household is not the same permission as deleting it. The picture of a
   *    personal rule under a service condition is its owner's (`gateOwner`), not
   *    of whoever else received it.
   *  - **a poster goes with its video.** A timelapse's still is indexed as its
   *    own row and listed only through `posterArtifactId`; leaving it behind
   *    makes a row nothing lists and bytes nothing names. This repo has spent
   *    two sessions on exactly that shape in other tables.
   *
   * Returns the ids whose rows are gone — empty when there was nothing to do OR
   * nothing the caller may remove, deliberately the same answer: a surface that
   * distinguished them would report what other people own.
   */
  async deleteOwned(artifactId: string, viewer: NcArtifactViewer): Promise<readonly string[]> {
    const row = await this.readRow(artifactId)
    if (row === null || !this.mayRead(row.data, viewer)) return []
    const owners = [row.ownerUserId, row.data['gateOwner']]
    if (!viewer.isAdmin && (viewer.userId === '' || !owners.includes(viewer.userId))) return []
    const ids = [artifactId]
    const poster = row.record.posterArtifactId
    if (poster !== undefined && poster.length > 0 && poster !== artifactId) ids.push(poster)
    const gone: string[] = []
    for (const id of ids) {
      try {
        const body = id === artifactId ? row : await this.readRow(id)
        if (body !== null && !(await this.release(body.ownerRecordId))) {
          this.logger.warn('artifact body could not be released — the row is kept', {
            meta: { artifactId: id },
          })
          continue
        }
        await this.rows.delete(id)
        gone.push(id)
      } catch (err) {
        this.logger.warn('artifact row could not be deleted', {
          meta: { artifactId: id, error: String(err) },
        })
      }
    }
    return gone
  }

  /**
   * Resolve an id for the BYTES route — visibility-free by design.
   *
   * The route is served `authenticated`, so the hub has already established a
   * principal; what this answers is only "is this id an indexed artefact, and is
   * it still meant to exist". Per-user artefact scoping on the byte route would
   * be a second authorization model layered on an unguessable id, and this repo
   * has one of those already (`data-plane-access.ts`): a plane serving ONE item
   * the caller had to be told about is `authenticated`.
   */
  async resolve(artifactId: string): Promise<NcArtifactRecord | null> {
    const row = await this.readRow(artifactId)
    return row?.record ?? null
  }

  /** One row by primary key, parsed. Null when absent or no longer valid. */
  private async readRow(artifactId: string): Promise<StoredArtifact | null> {
    let row: Record<string, unknown>
    try {
      const found = await this.rows.get(artifactId)
      if (found === null) return null
      row = found.data
    } catch (err) {
      this.logger.warn('artifact index lookup failed', {
        meta: { artifactId, error: String(err) },
      })
      return null
    }
    const parsed = NcArtifactRecordSchema.safeParse(row['record'])
    if (!parsed.success) return null
    const owner = row['ownerUserId']
    const ownerRecord = row['ownerRecordId']
    return {
      data: row,
      record: parsed.data,
      ownerUserId: typeof owner === 'string' ? owner : '',
      ownerRecordId: typeof ownerRecord === 'string' ? ownerRecord : '',
    }
  }

  /**
   * Retention: an expired row releases its body in the hub store (`setOwned(owner, [])`) and is
   * then dropped. This index is the ONE retention authority; the hub store holds no second clock.
   * A row whose release could not be asked stays and is tried again on the next pass, so a hub
   * outage never leaves a body nothing names.
   */
  async prune(): Promise<number> {
    let removed = 0
    try {
      const { rows } = await collectRecordPages(
        this.rows,
        { where: { expiresAt: { lt: this.now() } } },
        NC_ARTIFACT_PRUNE_SCAN_LIMIT,
      )
      const gone: string[] = []
      for (const row of rows) {
        const owner = row.data['ownerRecordId']
        if (typeof owner === 'string' && owner.length > 0 && !(await this.release(owner))) continue
        gone.push(row.id)
      }
      for (let at = 0; at < gone.length; at += ORPHAN_DELETE_BATCH) {
        removed += await this.rows.deleteMany(gone.slice(at, at + ORPHAN_DELETE_BATCH))
      }
      if (removed > 0) this.logger.debug('artifact index pruned', { meta: { removed } })
      return removed
    } catch (err) {
      this.logger.warn('artifact index prune failed', { meta: { error: String(err) } })
      return removed
    }
  }

  /**
   * The cutover: drop every row the pre-hub-store plane wrote (an id that is not a hub artifact
   * id). Their bodies were files on the node's own shelf, removed by the one-shot shelf cleanup;
   * nothing is migrated (planning#1404). Returns how many rows went.
   */
  async dropLegacyRows(): Promise<number> {
    const { rows } = await collectRecordPages(this.rows, {}, NC_ARTIFACT_PRUNE_SCAN_LIMIT)
    const legacy = rows.map((r) => r.id).filter((id) => !ARTIFACT_ID_PATTERN.test(id))
    let removed = 0
    for (let at = 0; at < legacy.length; at += ORPHAN_DELETE_BATCH) {
      removed += await this.rows.deleteMany(legacy.slice(at, at + ORPHAN_DELETE_BATCH))
    }
    return removed
  }

  /**
   * May this row be told to the viewer: a global artefact or his own (an admin: every one), and the
   * same readers as of the deliveries of its rule.
   */
  private mayRead(
    row: Readonly<Record<string, unknown>>,
    { userId, isAdmin }: NcArtifactViewer,
  ): boolean {
    const { ownerUserId = '', ruleId, gateOwner, readerUserIds } = row
    if (!isAdmin && ownerUserId !== '' && ownerUserId !== userId) return false
    if (Array.isArray(readerUserIds) && readerUserIds.includes(userId)) return true
    const payload = typeof gateOwner === 'string' ? { gateOwner } : {}
    return mayReadDelivery({ ruleId: String(ruleId ?? ''), payload }, userId, this.ruleOf)
  }

  /**
   * The list predicate over one row body: visibility ({@link mayRead}), kind, camera, rule and
   * expiry. Expiry is part of the predicate, never a post-page filter: a row the
   * shelf has already swept must not consume a slot of the page.
   */
  private predicate(
    query: NcArtifactQuery,
    viewer: NcArtifactViewer,
  ): (row: Record<string, unknown>) => boolean {
    // Unfiltered list = gallery tiles. Posters stay addressable by id (the
    // video row's `posterArtifactId`) and by an explicit `kinds` filter, but
    // they must not appear as their own cards.
    const kinds: ReadonlySet<unknown> = new Set<unknown>(
      query.kinds !== undefined && query.kinds.length > 0 ? query.kinds : NC_GALLERY_ARTIFACT_KINDS,
    )
    const devices: ReadonlySet<unknown> | null =
      query.deviceIds !== undefined && query.deviceIds.length > 0
        ? new Set<unknown>(query.deviceIds)
        : null
    const now = this.now()
    return (row) => {
      if (!this.mayRead(row, viewer)) return false
      if (!kinds.has(row['kind'])) return false
      if (devices !== null && !devices.has(row['deviceId'])) return false
      if (query.ruleId !== undefined && row['ruleId'] !== query.ruleId) return false
      const expiresAt = row['expiresAt']
      return typeof expiresAt === 'number' && expiresAt >= now
    }
  }

  /** Parse the record body, skipping rows that no longer validate. A degraded
   *  row must never cost the whole page. */
  private parseRows(
    rows: ReadonlyArray<{ readonly id: string; readonly data: Record<string, unknown> }>,
  ): readonly NcArtifactRecord[] {
    const out: NcArtifactRecord[] = []
    let skipped = 0
    for (const row of rows) {
      const parsed = NcArtifactRecordSchema.safeParse(row.data['record'])
      if (!parsed.success) {
        skipped += 1
        continue
      }
      out.push(parsed.data)
    }
    if (skipped > 0) {
      this.logger.warn('artifact index rows skipped as invalid', { meta: { skipped } })
    }
    return out
  }
}

/**
 * One artefact as its row body: the indexed scalars beside the full record. The
 * legacy table's column map, which the adoption mapper reproduces exactly.
 */
function artifactRowBody(
  record: NcArtifactRecord,
  { ownerUserId = '', ownerRecordId, gateOwner, readerUserIds }: RowOwnership,
): Record<string, unknown> {
  return {
    ownerRecordId,
    kind: record.kind,
    deviceId: record.deviceId,
    ruleId: record.ruleId ?? '',
    ownerUserId,
    capturedAt: record.capturedAt,
    expiresAt: record.expiresAt,
    ...(gateOwner === undefined ? {} : { gateOwner }),
    ...(readerUserIds === undefined ? {} : { readerUserIds: [...readerUserIds] }),
    record,
  }
}
