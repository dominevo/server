/**
 * A notifier group's look IMAGE on the artifact store (planning#1259 S2.3c; the artifact store is D1187, this design is D1196).
 *
 * The image is two artifacts of one owner record (`core-notifier` / `notifier-group-image` / the
 * group id): the ORIGINAL the person uploaded or imported, and the DERIVED square the phones draw.
 * A re-crop cuts a new derived square from the kept original. The group's config names both
 * (`GroupImageSchema`); nothing but an artifact id is stored, no URL and no bytes.
 *
 * Order of every write: derive, COMMIT the new artifacts beside the old ones, write the group's
 * config, and only then delete the replaced ones. A failure in between leaves a committed artifact
 * nobody references, which the boot reconcile removes; it never leaves a config pointing at a
 * deleted body.
 *
 * Every mutation of one group (a crop, a clear, a release, a reconcile) runs one at a time, because
 * `artifacts.setOwned` deletes every row of the owner record it does not list: two of them
 * interleaving would delete each other's fresh rows.
 *
 * The config itself is written in the queue every writer of a group shares (`GroupImageDeps.writes`),
 * from a fresh read, and only its `image` changes.
 *
 * KNOWN LEAK: the artifact store lists by one exact owner record, never by owner kind, so the
 * reconcile walks the groups that still exist. A group deleted while `release` failed keeps its
 * artifacts, and nothing can find them (D1196).
 */
import {
  type ArtifactOwner,
  type ArtifactRow,
  type ArtifactReadPolicy,
  type CapCaller,
  type GroupImage,
  type GroupImageCrop,
  type GroupImageImportResult,
  type GroupImageRefusal,
  type GroupImageSetResult,
  type GroupImageUploadResult,
  GroupImageSchema,
  type IScopedLogger,
  NOTIFIER_GROUP_ADDON_ID,
  type Target,
  artifactsCapability,
  errMsg,
} from '@dominevo/types'
import type { z } from 'zod'
import type { GroupSendLimiter } from './group-send-limiter.js'
import { createGroupQueue, type GroupQueue } from './group-queue.js'
import { requireGroupAccess } from './group-access.js'
import { groupError } from './group-errors.js'

/** The owner record kind of a group's image artifacts. */
export const GROUP_IMAGE_OWNER_KIND = 'notifier-group-image'

/** Every group's image is readable by any signed-in principal, a phone's credential included. */
const IMAGE_READ: ArtifactReadPolicy = { kind: 'signed-in' }

type ArtifactMethods = typeof artifactsCapability.methods
type PortMethod = 'openUpload' | 'importUrl' | 'derive' | 'describe' | 'setOwned' | 'listOwned'

/** The artifact calls the image service makes, typed from the cap itself. */
export type GroupImageArtifactPorts = {
  readonly [K in PortMethod]: (
    input: z.input<ArtifactMethods[K]['input']>,
  ) => Promise<z.output<ArtifactMethods[K]['output']>>
}

export interface GroupImageDeps {
  readonly groups: {
    readonly getById: (id: string) => Promise<Target | null>
    readonly upsert: (target: Target) => Promise<void>
  }
  readonly artifacts: GroupImageArtifactPorts
  /** The one queue of everything that writes a group, keyed by group id. */
  readonly writes: GroupQueue
  /** One bucket per person: the hub fetches the address a person typed, so how often is bounded. */
  readonly importLimiter?: GroupSendLimiter
  readonly now?: () => number
  readonly logger: IScopedLogger
}

export interface GroupImageService {
  requestUpload(groupId: string, caller: CapCaller): Promise<GroupImageUploadResult>
  importUrl(groupId: string, url: string, caller: CapCaller): Promise<GroupImageImportResult>
  setImage(
    groupId: string,
    artifactId: string,
    crop: GroupImageCrop,
    caller: CapCaller,
  ): Promise<GroupImageSetResult>
  setCrop(groupId: string, crop: GroupImageCrop, caller: CapCaller): Promise<GroupImageSetResult>
  clear(groupId: string, caller: CapCaller): Promise<GroupImageSetResult>
  /** Delete every artifact of a group that is gone. */
  release(groupId: string): Promise<void>
  /** Delete the committed artifacts no group config references (boot). */
  reconcile(groupIds: readonly string[]): Promise<void>
}

export function groupImageOwner(groupId: string): ArtifactOwner {
  return { addonId: NOTIFIER_GROUP_ADDON_ID, kind: GROUP_IMAGE_OWNER_KIND, recordId: groupId }
}

/** The artifact image a group's config holds, or null (none, or the legacy asset shape). */
export function groupImageOf(group: Target): GroupImage | null {
  const parsed = GroupImageSchema.safeParse(group.config['image'])
  return parsed.success ? parsed.data : null
}

function idsOf(image: GroupImage | null): readonly string[] {
  return image === null ? [] : [image.original.artifactId, image.artifactId]
}

function refused(
  reason: GroupImageRefusal,
  detail?: string,
): { ok: false; reason: GroupImageRefusal; detail?: string } {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail }
}

export function createGroupImageService(deps: GroupImageDeps): GroupImageService {
  const { artifacts, logger } = deps

  /** Every mutation of one group's artifacts, in order. */
  const exclusive = createGroupQueue()

  /** The gate every call passes: the one group gate (an administrator or the owner), an existing group. */
  const gate = (groupId: string, caller: CapCaller, action: string): Promise<Target> =>
    requireGroupAccess({ groups: deps.groups, logger }, groupId, caller, `image ${action}`)

  /**
   * Put `image` on the group AS IT IS NOW. Cutting a picture takes a while, so the group is read
   * and judged again in its own queue: a change that crossed it stays, and a group that was deleted
   * or handed over since is refused like at the door.
   */
  const writeImage = (
    groupId: string,
    image: GroupImage | null,
    caller: CapCaller,
    action: string,
  ): Promise<void> =>
    deps.writes(groupId, async () => {
      const group = await gate(groupId, caller, action)
      const { image: _old, ...rest } = group.config
      await deps.groups.upsert({
        ...group,
        config: image === null ? rest : { ...rest, image },
      })
    })

  /** After a refused write: the artifacts are what the group holds now, none when it is gone. */
  async function takeBack(groupId: string): Promise<void> {
    try {
      const group = await deps.groups.getById(groupId)
      const ids = group === null ? [] : [...idsOf(groupImageOf(group))]
      await artifacts.setOwned({ owner: groupImageOwner(groupId), ids })
    } catch (err: unknown) {
      logger.warn('the artifacts of a refused group image were not removed', {
        meta: { groupId, error: errMsg(err) },
      })
    }
  }

  /** Cut `crop` from the original, keep the original and the new square, write the config, drop the rest. */
  async function applyCrop(
    group: Target,
    originalId: string,
    crop: GroupImageCrop,
    caller: CapCaller,
    action: string,
  ): Promise<GroupImageSetResult> {
    const owner = groupImageOwner(group.id)
    const row = await artifacts.describe({ id: originalId })
    if (row === null) return refused('unknown-source')
    if (
      row.owner.addonId !== owner.addonId ||
      row.owner.kind !== owner.kind ||
      row.owner.recordId !== owner.recordId
    ) {
      return refused('not-this-groups')
    }
    const derived = await artifacts.derive({
      sourceId: originalId,
      transform: { kind: 'square-png', ...crop },
      read: IMAGE_READ,
    })
    if (!derived.ok) return refused(derived.reason, derived.detail)
    const previous = groupImageOf(group)
    if (previous?.artifactId === originalId) return refused('derived-not-original')
    const image: GroupImage = {
      artifactId: derived.artifact.id,
      original: { artifactId: originalId, crop },
    }
    const keep = [...new Set([...idsOf(image), ...idsOf(previous)])]
    const committed = await artifacts.setOwned({ owner, ids: keep })
    if (committed.skipped.length > 0) {
      logger.warn('group image refused: the artifact store skipped an id', {
        meta: { groupId: group.id, skipped: committed.skipped },
      })
      return refused('unknown-source')
    }
    try {
      await writeImage(group.id, image, caller, action)
    } catch (err: unknown) {
      await takeBack(group.id)
      throw err
    }
    await artifacts.setOwned({ owner, ids: [...idsOf(image)] })
    return { ok: true, image }
  }

  return {
    async requestUpload(groupId, caller) {
      await gate(groupId, caller, 'upload')
      const out = await artifacts.openUpload({
        owner: groupImageOwner(groupId),
        read: IMAGE_READ,
        userId: caller.userId,
      })
      return out.ok
        ? { ok: true, ticket: out.ticket, path: out.path, expiresAt: out.expiresAt }
        : refused(out.reason)
    },

    async importUrl(groupId, url, caller) {
      await gate(groupId, caller, 'import')
      const verdict = deps.importLimiter?.admit(caller.userId, (deps.now ?? Date.now)())
      if (verdict !== undefined && !verdict.allowed) {
        logger.warn('group image import refused: rate limited', {
          meta: { groupId, by: caller.userId, retryAfterMs: verdict.retryAfterMs },
        })
        throw groupError('rate-limited', Math.ceil(verdict.retryAfterMs / 1000))
      }
      const out = await artifacts.importUrl({
        owner: groupImageOwner(groupId),
        read: IMAGE_READ,
        url,
      })
      return out
    },

    setImage: (groupId, artifactId, crop, caller) =>
      exclusive(groupId, async () => {
        const group = await gate(groupId, caller, 'set')
        return applyCrop(group, artifactId, crop, caller, 'set')
      }),

    setCrop: (groupId, crop, caller) =>
      exclusive(groupId, async () => {
        const group = await gate(groupId, caller, 'crop')
        const current = groupImageOf(group)
        if (current === null) return refused('no-image')
        return applyCrop(group, current.original.artifactId, crop, caller, 'crop')
      }),

    clear: (groupId, caller) =>
      exclusive(groupId, async () => {
        await writeImage(groupId, null, caller, 'clear')
        await artifacts.setOwned({ owner: groupImageOwner(groupId), ids: [] })
        return { ok: true, image: null }
      }),

    release: (groupId) =>
      exclusive(groupId, async () => {
        try {
          await artifacts.setOwned({ owner: groupImageOwner(groupId), ids: [] })
        } catch (err: unknown) {
          // The group is already gone and nothing can enumerate its artifacts later: say so (D391).
          logger.warn('group image artifacts were not released after the group was deleted', {
            meta: { groupId, error: errMsg(err) },
          })
        }
      }),

    async reconcile(groupIds) {
      for (const groupId of groupIds) {
        try {
          await exclusive(groupId, () => reconcileOne(groupId))
        } catch (err: unknown) {
          logger.warn('group image reconcile failed; left as it is', {
            meta: { groupId, error: errMsg(err) },
          })
        }
      }
    },
  }

  /**
   * Remove what a group's config does not reference. DESTROYING work never rests on one read of the
   * group (D49): a first read that shows unreferenced committed artifacts is repeated, and only what
   * the SECOND read also leaves unreferenced is deleted.
   */
  async function reconcileOne(groupId: string): Promise<void> {
    const owner = groupImageOwner(groupId)
    const unreferenced = (group: Target | null, rows: readonly ArtifactRow[]): string[] => {
      const held = new Set(group === null ? [] : idsOf(groupImageOf(group)))
      return rows
        .filter((row) => row.state === 'committed' && !held.has(row.id))
        .map((row) => row.id)
    }
    const first = await deps.groups.getById(groupId)
    const seen = new Set(unreferenced(first, await artifacts.listOwned({ owner })))
    if (seen.size === 0) return
    const second = await deps.groups.getById(groupId)
    // `setOwned` deletes every row it does not list, so the list is read FRESH, right before it:
    // a staged upload stays, and so does anything committed since the first look (it was never judged);
    // only a row both looks saw unreferenced goes.
    const fresh = await artifacts.listOwned({ owner })
    const doomed = new Set(unreferenced(second, fresh).filter((rowId) => seen.has(rowId)))
    if (doomed.size === 0) return
    const keep = fresh.filter((row) => !doomed.has(row.id)).map((row) => row.id)
    const out = await artifacts.setOwned({ owner, ids: keep })
    logger.info('group image orphans removed', { meta: { groupId, deleted: out.deleted } })
  }
}
