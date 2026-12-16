import { createHash, randomBytes } from 'node:crypto'
import {
  ARTIFACT_ID_PATTERN,
  ARTIFACT_MAX_PER_OWNER,
  ARTIFACT_STAGED_TTL_MS,
  type ArtifactOwner,
  type ArtifactReadPolicy,
  type ArtifactRow,
  type ArtifactStoreResult,
  type ArtifactTransform,
  type CapCaller,
  type IScopedLogger,
  type RecordKindHandle,
} from '@dominevo/types'
import { deriveSquarePng, type ImageBody } from './artifact-image.js'
import type { ArtifactFiles } from './artifact-store.js'

export interface ArtifactServiceDeps {
  readonly files: ArtifactFiles
  readonly rows: RecordKindHandle<ArtifactRow>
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

  constructor(private readonly deps: ArtifactServiceDeps) {}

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

  /** The bytes of a stored artifact, or null when the row or the body is gone. */
  async readBytes(id: string): Promise<Buffer | null> {
    return this.deps.files.get(id)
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

  /** A new artifact cut from a stored one; the source row and bytes are left alone. */
  async derive(input: {
    readonly sourceId: string
    readonly transform: ArtifactTransform
    readonly actor: ArtifactActor
    readonly read?: ArtifactReadPolicy
  }): Promise<ArtifactStoreResult> {
    const source = await this.describe(input.sourceId)
    const bytes = source === null ? null : await this.deps.files.get(input.sourceId)
    if (source === null || bytes === null) return { ok: false, reason: 'unknown-source' }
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
      for (const record of page.records) await this.remove(record.id)
      if (page.records.length > 0) {
        this.deps.logger.info('staged artifacts swept', { meta: { count: page.records.length } })
      }
      return page.records.length
    })
  }

  private async remove(id: string): Promise<void> {
    await this.deps.rows.delete(id)
    this.cache.delete(id)
    await this.deps.files.remove(id)
  }
}
