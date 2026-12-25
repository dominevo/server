/**
 * Generic resource sharing (planning#946): `(resource, userId)` grants.
 *
 * Ownership is not stored here. The owning addon (`local-auth`) builds one
 * `ownerOf` resolver per kind in its own init, each reading the owner through
 * `ctx.api`, and hands the map to the constructor. A kind with no resolver, a
 * resource its resolver reports as ownerless, or a resolver that throws is
 * managed by admins only. The owner-or-admin rule is enforced in ONE place,
 * {@link SharingStore.assertMayManage}.
 */
import {
  type CapCaller,
  type RecordKindHandle,
  type RecordRow,
  type ShareGrant,
  type ShareLevel,
  type ShareResource,
  type ShareResourceKind,
  userError,
} from '@dominevo/types'
import { type SharingGrantBody, sharingGrantRecordId } from './sharing-record-kinds.js'

/** The owning user of a resource, or `null` when it has none (or does not exist). */
export type ShareOwnerResolver = (resourceId: string) => Promise<string | null>

/** Resolvers by kind; a kind absent from the map has no owner. */
export type ShareOwnerResolvers = Readonly<Partial<Record<ShareResourceKind, ShareOwnerResolver>>>

/** The one log method the store uses, so a spec can observe it. */
export interface SharingLogger {
  warn(
    message: string,
    context?: { readonly tags?: Readonly<Record<string, string | number>> },
  ): void
}

export interface SharingStoreOptions {
  readonly now?: () => number
  readonly owners?: ShareOwnerResolvers
  readonly logger?: SharingLogger
}

/** The caller facts the rules need. */
export type SharingCaller = Pick<CapCaller, 'userId' | 'isAdmin'>

const PAGE = 200

function toGrant(body: SharingGrantBody): ShareGrant {
  return {
    resource: { kind: body.kind, id: body.resourceId },
    userId: body.userId,
    grantedBy: body.grantedBy,
    grantedAt: body.grantedAt,
    ...(body.level !== undefined ? { level: body.level } : {}),
  }
}

/** The one kind whose grants have a level. */
function assertLevel(kind: ShareResourceKind, level: ShareLevel | undefined): void {
  if (kind === 'dashboard' && level === undefined) {
    throw userError(
      'system.sharing-level-required',
      undefined,
      'Choose whether the person can only view the dashboard or also edit it',
    )
  }
  if (kind !== 'dashboard' && level !== undefined) {
    throw userError(
      'system.sharing-level-refused',
      undefined,
      'Sharing this kind of resource has no levels',
    )
  }
}

export class SharingStore {
  private readonly now: () => number
  private readonly owners: ShareOwnerResolvers
  private readonly logger: SharingLogger | null
  private userExists: ((userId: string) => Promise<boolean>) | null = null

  constructor(
    private readonly kind: RecordKindHandle<SharingGrantBody>,
    options: SharingStoreOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.owners = options.owners ?? {}
    this.logger = options.logger ?? null
  }

  /** When set, a grant to a user the directory does not know is refused. */
  setUserExists(check: (userId: string) => Promise<boolean>): void {
    this.userExists = check
  }

  async ownerOf(resource: ShareResource): Promise<string | null> {
    const resolver = this.owners[resource.kind]
    if (resolver === undefined) return null
    try {
      return await resolver(resource.id)
    } catch (error: unknown) {
      // A resolver that cannot answer must not make anybody an owner: the
      // resource is administered by admins until it can.
      this.logger?.warn(
        `sharing: owner of ${resource.kind} ${resource.id} could not be resolved: ${
          error instanceof Error ? error.message : String(error)
        }`,
        // A device line carries its numeric id as a tag (the grouping key per camera).
        resource.kind === 'device' && Number.isInteger(Number(resource.id))
          ? { tags: { deviceId: Number(resource.id) } }
          : undefined,
      )
      return null
    }
  }

  // ── internal reads for the enforcement points ─────────────────────

  async grantsFor(kind: ShareResourceKind, id: string): Promise<readonly ShareGrant[]> {
    const rows = await this.scan({ kind, resourceId: id })
    return rows.map((r) => toGrant(r.data)).toSorted((a, b) => a.userId.localeCompare(b.userId))
  }

  async resourcesSharedWith(userId: string, kind: ShareResourceKind): Promise<readonly string[]> {
    const rows = await this.scan({ userId, kind })
    return rows.map((r) => r.data.resourceId).toSorted()
  }

  /** Every grant of one kind, for an index built over all of them. */
  async grantsOfKind(kind: ShareResourceKind): Promise<readonly ShareGrant[]> {
    return (await this.scan({ kind })).map((r) => toGrant(r.data))
  }

  /** The grant one user holds on a resource, or `null`. */
  async grantOf(resource: ShareResource, userId: string): Promise<ShareGrant | null> {
    const row = await this.kind.get(sharingGrantRecordId(resource.kind, resource.id, userId))
    return row === null ? null : toGrant(row.data)
  }

  /** Every grant of a resource that is gone. Returns how many. */
  async wipeResource(resource: ShareResource): Promise<number> {
    const rows = await this.scan({ kind: resource.kind, resourceId: resource.id })
    return rows.length === 0 ? 0 : this.kind.deleteMany(rows.map((r) => r.id))
  }

  // ── the cap surface ───────────────────────────────────────────────

  async listGrants(caller: SharingCaller, resource: ShareResource): Promise<readonly ShareGrant[]> {
    await this.assertMayManage(caller, resource)
    return this.grantsFor(resource.kind, resource.id)
  }

  async grant(
    caller: SharingCaller,
    input: {
      readonly resource: ShareResource
      readonly userId: string
      readonly level?: ShareLevel
    },
  ): Promise<ShareGrant> {
    const owner = await this.assertMayManage(caller, input.resource)
    assertLevel(input.resource.kind, input.level)
    if (input.resource.kind === 'dashboard' && owner === null) {
      // Every dashboard has an owner: none means there is no such dashboard (or it cannot be read).
      throw userError(
        'system.sharing-dashboard-not-found',
        undefined,
        'This dashboard does not exist',
      )
    }
    if (input.userId === caller.userId || input.userId === owner) {
      throw userError(
        'system.sharing-self',
        undefined,
        'A resource cannot be shared with its owner or with yourself',
      )
    }
    if (this.userExists !== null && !(await this.userExists(input.userId))) {
      throw userError(
        'system.user-not-found',
        { id: input.userId },
        `User with id "${input.userId}" not found`,
      )
    }
    const id = sharingGrantRecordId(input.resource.kind, input.resource.id, input.userId)
    const existing = await this.kind.get(id)
    if (existing !== null && existing.data.level === input.level) return toGrant(existing.data)
    const body: SharingGrantBody = {
      kind: input.resource.kind,
      resourceId: input.resource.id,
      userId: input.userId,
      grantedBy: caller.userId,
      grantedAt: this.now(),
      ...(input.level !== undefined ? { level: input.level } : {}),
    }
    // `ifRev` 0 = "must not exist": a racing second grant fails instead of overwriting.
    await this.kind.put({ id, data: body }, { ifRev: existing?.rev ?? 0 })
    return toGrant(body)
  }

  async revoke(
    caller: SharingCaller,
    input: { readonly resource: ShareResource; readonly userId: string },
  ): Promise<{ readonly removed: boolean }> {
    await this.assertMayManage(caller, input.resource)
    const removed = await this.kind.delete(
      sharingGrantRecordId(input.resource.kind, input.resource.id, input.userId),
    )
    return { removed }
  }

  async listSharedWithMe(caller: SharingCaller): Promise<readonly ShareGrant[]> {
    const rows = await this.scan({ userId: caller.userId })
    return rows
      .map((r) => toGrant(r.data))
      .toSorted((a, b) =>
        `${a.resource.kind}|${a.resource.id}`.localeCompare(`${b.resource.kind}|${b.resource.id}`),
      )
  }

  /** Every grant of a user goes (user delete). Returns how many. */
  async wipeUser(userId: string): Promise<number> {
    const rows = await this.scan({ userId })
    return rows.length === 0 ? 0 : this.kind.deleteMany(rows.map((r) => r.id))
  }

  /**
   * The ONE owner-or-admin rule. Returns the owner it resolved (or `null`).
   * A non-admin is admitted only as the resource's owner.
   */
  private async assertMayManage(
    caller: SharingCaller,
    resource: ShareResource,
  ): Promise<string | null> {
    const owner = await this.ownerOf(resource)
    if (!caller.isAdmin && owner !== caller.userId) {
      throw userError(
        'system.sharing-not-owner',
        undefined,
        'Only the owner of a resource or an administrator can change who it is shared with',
      )
    }
    return owner
  }

  private async scan(
    where: Readonly<Record<string, string>>,
  ): Promise<readonly RecordRow<SharingGrantBody>[]> {
    const out: RecordRow<SharingGrantBody>[] = []
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        where,
        limit: PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      out.push(...page.records)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
  }
}
