/**
 * Generic resource sharing (planning#946): `(resource, userId)` grants.
 *
 * Ownership is not stored here. Each kind has an `ownerOf` resolver registered
 * by whoever owns that kind (the device owner, the notification-target owner);
 * a kind with no resolver, or a resource it reports as ownerless, is managed by
 * admins only. The owner-or-admin rule is enforced in ONE place,
 * {@link SharingStore.assertMayManage}.
 */
import {
  type CapCaller,
  type RecordKindHandle,
  type RecordRow,
  type ShareGrant,
  type ShareResource,
  type ShareResourceKind,
  userError,
} from '@dominevo/types'
import { type SharingGrantBody, sharingGrantRecordId } from './sharing-record-kinds.js'

/** The owning user of a resource, or `null` when it has none (or does not exist). */
export type ShareOwnerResolver = (resourceId: string) => Promise<string | null>

export interface SharingStoreOptions {
  readonly now?: () => number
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
  }
}

export class SharingStore {
  private readonly now: () => number
  private readonly owners = new Map<ShareResourceKind, ShareOwnerResolver>()
  private userExists: ((userId: string) => Promise<boolean>) | null = null

  constructor(
    private readonly kind: RecordKindHandle<SharingGrantBody>,
    options: SharingStoreOptions = {},
  ) {
    this.now = options.now ?? Date.now
  }

  /** The registration point for a kind's owner authority (device, notification-target). */
  setOwnerResolver(kind: ShareResourceKind, resolver: ShareOwnerResolver): void {
    this.owners.set(kind, resolver)
  }

  /** When set, a grant to a user the directory does not know is refused. */
  setUserExists(check: (userId: string) => Promise<boolean>): void {
    this.userExists = check
  }

  async ownerOf(resource: ShareResource): Promise<string | null> {
    const resolver = this.owners.get(resource.kind)
    return resolver === undefined ? null : resolver(resource.id)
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

  // ── the cap surface ───────────────────────────────────────────────

  async listGrants(caller: SharingCaller, resource: ShareResource): Promise<readonly ShareGrant[]> {
    await this.assertMayManage(caller, resource)
    return this.grantsFor(resource.kind, resource.id)
  }

  async grant(
    caller: SharingCaller,
    input: { readonly resource: ShareResource; readonly userId: string },
  ): Promise<ShareGrant> {
    const owner = await this.assertMayManage(caller, input.resource)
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
    if (existing !== null) return toGrant(existing.data)
    const body: SharingGrantBody = {
      kind: input.resource.kind,
      resourceId: input.resource.id,
      userId: input.userId,
      grantedBy: caller.userId,
      grantedAt: this.now(),
    }
    // `ifRev` 0 = "must not exist": a racing second grant fails instead of overwriting.
    await this.kind.put({ id, data: body }, { ifRev: 0 })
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
