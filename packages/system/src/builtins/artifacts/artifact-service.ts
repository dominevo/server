import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  ARTIFACT_ID_PATTERN,
  ARTIFACT_LINK_MAX_TTL_MS,
  ARTIFACT_LINK_MAX_USES,
  ARTIFACT_MAX_PER_OWNER,
  ARTIFACT_STAGED_TTL_MS,
  type ArtifactLinkRow,
  type ArtifactOwner,
  type ArtifactReadPolicy,
  type ArtifactReservation,
  type ArtifactRow,
  type ArtifactStoreResult,
  type ArtifactTransform,
  type CapCaller,
  isResizableArtifactMime,
  type IScopedLogger,
  type RecordKindHandle,
} from '@dominevo/types'
import { ArtifactReservations } from './artifact-reservations.js'
import { deriveSquarePng, type ImageBody } from './artifact-image.js'
import type { ArtifactMediaFiles, ReceivedBody } from './artifact-media-files.js'
import type { ArtifactFiles } from './artifact-store.js'

/** The default life and uses of a minted link when the caller names none. */
export const ARTIFACT_LINK_DEFAULT_TTL_MS: number = 60 * 60 * 1000

export function hashLinkTicket(ticket: string): string {
  return createHash('sha256').update(ticket).digest('hex')
}

export interface ArtifactServiceDeps {
  readonly files: ArtifactFiles
  /** The bodies of `media` artifacts; absent where the hub has no `artifacts` storage location. */
  readonly media?: ArtifactMediaFiles
  readonly rows: RecordKindHandle<ArtifactRow>
  readonly links: RecordKindHandle<ArtifactLinkRow>
  readonly reservations: RecordKindHandle<ArtifactReservation>
  readonly now: () => number
  readonly logger: IScopedLogger
  /** Test seam: the id generator. */
  readonly newId?: () => string
}

export interface NewArtifact {
  readonly owner: ArtifactOwner
  readonly read: ArtifactReadPolicy
  readonly actor: ArtifactActor
  readonly image: ImageBody
}

export function newArtifactId(): string {
  return `art_${randomBytes(16).toString('base64url')}`
}

/** Who is changing artifacts: a person (or an addon acting as the system administrator). */
export interface ArtifactActor {
  readonly userId: string
  readonly isAdmin: boolean
}

export const SYSTEM_ACTOR: ArtifactActor = { userId: 'system', isAdmin: true }

/**
 * The actor of a cap call, from the caller the HUB stamped. A call that carries none is an
 * addon's own (`ctx.api` holds no session) and is the system administrator. A device credential
 * only reads, so it is refused here, before anything is looked at.
 */
export function actorOf(caller: CapCaller | undefined): ArtifactActor {
  if (caller === undefined) return SYSTEM_ACTOR
  if (caller.deviceBinding !== undefined) {
    throw new Error('a device credential reads artifacts, it never changes them')
  }
  return { userId: caller.userId, isAdmin: caller.isAdmin }
}

/** Changing or deleting an artifact: its creator, or an administrator. */
export function mayChange(row: ArtifactRow, actor: ArtifactActor): boolean {
  return actor.isAdmin || row.createdBy === actor.userId
}

function ownerWhere(owner: ArtifactOwner): Record<string, string> {
  return {
    'owner.addonId': owner.addonId,
    'owner.kind': owner.kind,
    'owner.recordId': owner.recordId,
  }
}

function sameOwner(a: ArtifactOwner, b: ArtifactOwner): boolean {
  return a.addonId === b.addonId && a.kind === b.kind && a.recordId === b.recordId
}

/**
 * The artifact rows and the lifecycle over them. A row is immutable until THIS process deletes it
 * (a commit only flips `state`, which no read decides on), so a read is served from an in-process
 * map once seen. Writes that look at an owner's rows run one at a time: the per-owner bound and
 * `setOwned`'s reconcile must not interleave.
 */
export class ArtifactService {
  private readonly cache = new Map<string, ArtifactRow>()
  private chain: Promise<unknown> = Promise.resolve()

  /** The ids handed out before their body: read by the plane, filled by {@link storeMedia}. */
  readonly reservations: ArtifactReservations

  constructor(private readonly deps: ArtifactServiceDeps) {
    this.reservations = new ArtifactReservations({
      rows: deps.reservations,
      now: deps.now,
      logger: deps.logger,
      newId: deps.newId ?? newArtifactId,
    })
  }

  /** The body of a reserved id will not come. False when it did, or when `owner` never reserved it. */
  giveUpReservation(id: string, owner: ArtifactOwner): Promise<boolean> {
    return this.exclusive(async () =>
      (await this.describe(id)) === null ? this.reservations.giveUp(id, owner) : false,
    )
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work, work)
    this.chain = run.catch(() => undefined)
    return run
  }

  /** The row, or null for an unknown or malformed id. A failed read throws; it is never "unknown". */
  async describe(id: string): Promise<ArtifactRow | null> {
    if (!ARTIFACT_ID_PATTERN.test(id)) return null
    const cached = this.cache.get(id)
    if (cached !== undefined) return cached
    const found = await this.deps.rows.get(id)
    if (found === null) return null
    this.cache.set(id, found.data)
    return found.data
  }

  /** The bytes of a `config` artifact, or null when the row or the body is gone. */
  async readBytes(id: string): Promise<Buffer | null> {
    return this.deps.files.get(id)
  }

  /** The whole body of one row, either placement, or null when it is gone. Bounded by the mime. */
  async readRowBytes(row: ArtifactRow): Promise<Buffer | null> {
    if (row.placement !== 'media') return this.deps.files.get(row.id)
    const path = await this.mediaPath(row)
    if (path === null) return null
    try {
      return await readFile(path)
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT')
        return null
      throw err
    }
  }

  /** Where a `media` body lives, or null for a `config` row or an unresolvable root. Never leaves the hub. */
  async mediaPath(row: ArtifactRow): Promise<string | null> {
    if (row.placement !== 'media' || row.deviceId === undefined || this.deps.media === undefined) {
      return null
    }
    return this.deps.media.pathOf(row.deviceId, row.id)
  }

  /** The size on disk of a `media` body by `stat` alone; null when it is gone. */
  async mediaSize(row: ArtifactRow): Promise<number | null> {
    if (row.placement !== 'media' || row.deviceId === undefined || this.deps.media === undefined) {
      return null
    }
    return this.deps.media.size(row.deviceId, row.id)
  }

  async listOwned(owner: ArtifactOwner): Promise<readonly ArtifactRow[]> {
    const page = await this.deps.rows.query({ where: ownerWhere(owner), limit: 100 })
    return page.records.map((record) => record.data)
  }

  /**
   * May the actor put another artifact on this owner record? An administrator always; anyone else
   * only while the record holds nothing created by someone else (staged or committed).
   */
  async mayAttach(owner: ArtifactOwner, actor: ArtifactActor): Promise<boolean> {
    if (actor.isAdmin) return true
    return (await this.listOwned(owner)).every((row) => row.createdBy === actor.userId)
  }

  /** How many artifacts the owner record holds now (staged included). */
  async countOwned(owner: ArtifactOwner): Promise<number> {
    return (await this.listOwned(owner)).length
  }

  /** Store a decoded image as a staged artifact of `owner`. */
  store(input: NewArtifact): Promise<ArtifactStoreResult> {
    return this.exclusive(async () => {
      if (!(await this.mayAttach(input.owner, input.actor))) {
        this.deps.logger.info('artifact refused: the record holds another person’s artifacts', {
          meta: { owner: input.owner, userId: input.actor.userId },
        })
        return { ok: false, reason: 'not-yours' }
      }
      if ((await this.countOwned(input.owner)) >= ARTIFACT_MAX_PER_OWNER) {
        return { ok: false, reason: 'too-many-for-owner' }
      }
      const id = (this.deps.newId ?? newArtifactId)()
      const row: ArtifactRow = {
        id,
        owner: input.owner,
        mime: input.image.mime,
        placement: 'config',
        sizeBytes: input.image.bytes.length,
        sha256: createHash('sha256').update(input.image.bytes).digest('hex'),
        width: input.image.width,
        height: input.image.height,
        read: input.read,
        state: 'staged',
        createdBy: input.actor.userId,
        createdAt: this.deps.now(),
      }
      // Bytes first: a row without a body is the worse failure.
      await this.deps.files.put(id, input.image.bytes)
      try {
        await this.deps.rows.put({ id, data: row })
      } catch (err: unknown) {
        await this.deps.files.remove(id)
        throw err
      }
      this.cache.set(id, row)
      this.deps.logger.info('artifact stored', {
        meta: { id, owner: input.owner, bytes: row.sizeBytes, mime: row.mime },
      })
      return { ok: true, artifact: row }
    })
  }

  /**
   * Keep a received body as a staged `media` artifact of `owner`, belonging to `deviceId`. The
   * temp file is adopted (renamed into `<root>/<deviceId>/store/<id>`) only after the owner
   * checks pass, and discarded on any refusal; a row that cannot be written takes its body with it.
   */
  storeMedia(input: {
    readonly owner: ArtifactOwner
    readonly read: ArtifactReadPolicy
    readonly actor: ArtifactActor
    readonly deviceId: number
    readonly body: ReceivedBody
    /** The id handed out for this body before it existed. */
    readonly reservedId?: string
  }): Promise<ArtifactStoreResult> {
    return this.exclusive(async () => {
      const media = this.deps.media
      const refuse = async (
        reason: 'media-unavailable' | 'not-yours' | 'too-many-for-owner' | 'reservation-closed',
      ): Promise<ArtifactStoreResult> => {
        if (media !== undefined) await media.discard(input.body)
        return { ok: false, reason }
      }
      if (media === undefined) return refuse('media-unavailable')
      if (!(await this.mayAttach(input.owner, input.actor))) return refuse('not-yours')
      if ((await this.countOwned(input.owner)) >= ARTIFACT_MAX_PER_OWNER) {
        return refuse('too-many-for-owner')
      }
      const { reservedId } = input
      const reserved =
        reservedId === undefined
          ? null
          : await this.reservations.open(reservedId, input.owner, input.deviceId)
      if (reservedId !== undefined && reserved === null) return refuse('reservation-closed')
      const id = reserved?.id ?? (this.deps.newId ?? newArtifactId)()
      const row: ArtifactRow = {
        id,
        owner: input.owner,
        mime: input.body.mime,
        placement: 'media',
        deviceId: input.deviceId,
        sizeBytes: input.body.sizeBytes,
        sha256: input.body.sha256,
        ...(input.body.width !== undefined ? { width: input.body.width } : {}),
        ...(input.body.height !== undefined ? { height: input.body.height } : {}),
        // Whoever was told "still being made" is whoever may read it.
        read: reserved?.read ?? input.read,
        state: 'staged',
        createdBy: input.actor.userId,
        createdAt: this.deps.now(),
      }
      try {
        await media.adopt(input.body, input.deviceId, id)
      } catch (err: unknown) {
        await media.discard(input.body)
        throw err
      }
      try {
        await this.deps.rows.put({ id, data: row })
      } catch (err: unknown) {
        await media.remove(input.deviceId, id)
        throw err
      }
      this.cache.set(id, row)
      if (reserved !== null) await this.reservations.filled(id)
      this.deps.logger.info('artifact media stored', {
        tags: { deviceId: input.deviceId },
        meta: { id, owner: input.owner, bytes: row.sizeBytes, mime: row.mime },
      })
      return { ok: true, artifact: row }
    })
  }

  /**
   * Mint a link for one artifact: the ticket (shown once, never stored) and its expiry. The
   * creator or an administrator only; an unknown id and a stranger look alike (`null`).
   */
  mintLink(input: {
    readonly id: string
    readonly actor: ArtifactActor
    readonly ttlMs?: number
    readonly maxUses?: number
  }): Promise<{
    readonly ticket: string
    readonly expiresAt: number
    readonly maxUses: number
  } | null> {
    return this.exclusive(async () => {
      const row = await this.describe(input.id)
      if (row === null || !mayChange(row, input.actor)) return null
      const ttl = Math.min(input.ttlMs ?? ARTIFACT_LINK_DEFAULT_TTL_MS, ARTIFACT_LINK_MAX_TTL_MS)
      const maxUses = Math.min(input.maxUses ?? 1, ARTIFACT_LINK_MAX_USES)
      const ticket = randomBytes(16).toString('base64url')
      const expiresAt = this.deps.now() + ttl
      await this.deps.links.put({
        id: hashLinkTicket(ticket),
        data: {
          id: hashLinkTicket(ticket),
          artifactId: row.id,
          expiresAt,
          usesLeft: maxUses,
          createdBy: input.actor.userId,
        },
      })
      this.deps.logger.info('artifact link minted', {
        ...(row.deviceId !== undefined ? { tags: { deviceId: row.deviceId } } : {}),
        meta: { id: row.id, expiresAt, maxUses },
      })
      return { ticket, expiresAt, maxUses }
    })
  }

  /** The link rows of one artifact (hashes, never tickets). */
  async listLinksOf(id: string): Promise<readonly ArtifactLinkRow[]> {
    const page = await this.deps.links.query({ where: { artifactId: id }, limit: 200 })
    return page.records.map((record) => record.data)
  }

  /**
   * The artifact a link ticket opens, or null when the ticket is unknown, expired, spent or its
   * artifact is gone. `spend` takes one use (a GET that starts the body); a HEAD and a `Range`
   * continuation look without spending. The ticket is only ever compared by its hash.
   */
  resolveLink(ticket: string, spend: boolean): Promise<ArtifactRow | null> {
    return this.exclusive(async () => {
      if (!/^[A-Za-z0-9_-]{22}$/.test(ticket)) return null
      const found = await this.deps.links.get(hashLinkTicket(ticket))
      if (found === null) return null
      const link = found.data
      if (link.expiresAt <= this.deps.now() || link.usesLeft <= 0) return null
      const row = await this.describe(link.artifactId)
      if (row === null) {
        await this.deps.links.delete(link.id)
        return null
      }
      if (spend) await this.deps.links.patch(link.id, { usesLeft: link.usesLeft - 1 })
      return row
    })
  }

  /**
   * Delete every `media` artifact of one device: the rows, the bodies, their links and the
   * device's `store/` directory. Another device's artifacts are never looked at.
   */
  removeDevice(deviceId: number): Promise<{ readonly rows: number; readonly bodies: number }> {
    return this.exclusive(async () => {
      const page = await this.deps.rows.query({
        where: { placement: 'media', deviceId },
        limit: 1000,
      })
      if (page.records.length >= 1000) {
        this.deps.logger.warn(
          'device artifacts: removal page full, a later removal finishes the rest',
          {
            tags: { deviceId },
            meta: { limit: 1000 },
          },
        )
      }
      for (const record of page.records) await this.remove(record.id)
      await this.reservations.removeDevice(deviceId)
      const bodies =
        this.deps.media === undefined ? 0 : await this.deps.media.removeDevice(deviceId)
      if (page.records.length > 0 || bodies > 0) {
        this.deps.logger.info('device artifacts removed', {
          tags: { deviceId },
          meta: { rows: page.records.length, bodies },
        })
      }
      return { rows: page.records.length, bodies }
    })
  }

  /** The devices that hold `media` artifacts, with how many each. */
  async listDeviceHoldings(): Promise<ReadonlyMap<number, number>> {
    const page = await this.deps.rows.query({ where: { placement: 'media' }, limit: 1000 })
    if (page.records.length >= 1000) {
      this.deps.logger.warn(
        'device artifacts: holdings listing hit its page limit, counts are partial',
        {
          meta: { limit: 1000 },
        },
      )
    }
    const held = new Map<number, number>()
    for (const record of page.records) {
      const deviceId = record.data.deviceId
      if (deviceId !== undefined) held.set(deviceId, (held.get(deviceId) ?? 0) + 1)
    }
    return held
  }

  /** A new artifact cut from a stored one; the source row and bytes are left alone. */
  async derive(input: {
    readonly sourceId: string
    readonly transform: ArtifactTransform
    readonly actor: ArtifactActor
    readonly read?: ArtifactReadPolicy
  }): Promise<ArtifactStoreResult> {
    const source = await this.describe(input.sourceId)
    const bytes = source === null ? null : await this.readRowBytes(source)
    if (source === null || bytes === null) return { ok: false, reason: 'unknown-source' }
    if (!isResizableArtifactMime(source.mime) || source.mime === 'image/gif') {
      return { ok: false, reason: 'unsupported-format', detail: source.mime }
    }
    if (!mayChange(source, input.actor)) {
      this.deps.logger.info('artifact derive refused: not the creator', {
        meta: { id: input.sourceId, userId: input.actor.userId },
      })
      return { ok: false, reason: 'not-yours' }
    }
    const cut = await deriveSquarePng(bytes, input.transform)
    if (!cut.ok)
      return {
        ok: false,
        reason: cut.reason,
        ...(cut.detail !== undefined ? { detail: cut.detail } : {}),
      }
    return this.store({
      owner: source.owner,
      read: input.read ?? source.read,
      actor: input.actor,
      image: cut.image,
    })
  }

  /**
   * Make `ids` the artifacts of `owner`: commit the listed ones that belong to it, delete every
   * other artifact of that owner record. An id of another record is skipped, never touched. An
   * actor who is not an administrator changes only what it created: another person's artifact of
   * the record is neither committed nor deleted, and listing it is a skip.
   */
  setOwned(
    owner: ArtifactOwner,
    ids: readonly string[],
    actor: ArtifactActor,
  ): Promise<{ committed: string[]; deleted: number; skipped: string[] }> {
    return this.exclusive(async () => {
      const held = await this.listOwned(owner)
      const changeable = held.filter((row) => mayChange(row, actor))
      const keep = new Set(ids)
      const committed: string[] = []
      const skipped: string[] = []
      for (const id of keep) {
        const row = changeable.find((candidate) => candidate.id === id)
        if (row === undefined || !sameOwner(row.owner, owner)) {
          skipped.push(id)
          continue
        }
        if (row.state !== 'committed') {
          await this.deps.rows.patch(id, { state: 'committed' })
          this.cache.set(id, { ...row, state: 'committed' })
        }
        committed.push(id)
      }
      let deleted = 0
      for (const row of changeable) {
        if (keep.has(row.id)) continue
        await this.remove(row.id)
        deleted += 1
      }
      if (deleted > 0 || skipped.length > 0) {
        this.deps.logger.info('artifacts reconciled', {
          meta: { owner, committed: committed.length, deleted, skipped: skipped.length },
        })
      }
      return { committed, deleted, skipped }
    })
  }

  /** Delete the staged artifacts nobody committed within their window. Returns how many went. */
  sweepStaged(): Promise<number> {
    return this.exclusive(async () => {
      const cutoff = this.deps.now() - ARTIFACT_STAGED_TTL_MS
      const page = await this.deps.rows.query({
        where: { state: 'staged', createdAt: { lt: cutoff } },
        limit: 200,
      })
      if (page.records.length >= 200) {
        this.deps.logger.warn('staged artifacts: sweep page full, the next sweep takes the rest', {
          meta: { limit: 200 },
        })
      }
      for (const record of page.records) await this.remove(record.id)
      if (page.records.length > 0) {
        this.deps.logger.info('staged artifacts swept', { meta: { count: page.records.length } })
      }
      return page.records.length
    })
  }

  private async remove(id: string): Promise<void> {
    const row = await this.describe(id)
    await this.deps.rows.delete(id)
    this.cache.delete(id)
    const links = await this.deps.links.query({ where: { artifactId: id }, limit: 200 })
    if (links.records.length >= 200) {
      this.deps.logger.warn('artifact links: removal page full, older links expire by their ttl', {
        meta: { id, limit: 200 },
      })
    }
    if (links.records.length > 0) {
      await this.deps.links.deleteMany(links.records.map((link) => link.id))
    }
    if (row?.placement === 'media' && row.deviceId !== undefined) {
      await this.deps.media?.remove(row.deviceId, id)
    } else {
      await this.deps.files.remove(id)
    }
  }
}
