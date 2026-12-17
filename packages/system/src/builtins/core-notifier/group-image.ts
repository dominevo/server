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
  type GroupLookPreset,
  type IScopedLogger,
  NOTIFIER_GROUP_ADDON_ID,
  NOTIFIER_GROUP_KIND,
  type PeerBytesTicket,
  type Target,
  artifactsCapability,
  errMsg,
} from '@dominevo/types'
import type { z } from 'zod'
import { groupError } from './group-errors.js'

/** The owner record kind of a group's image artifacts. */
export const GROUP_IMAGE_OWNER_KIND = 'notifier-group-image'

/** The whole image: the crop of an image taken as it is (a preset's). */
export const WHOLE_IMAGE_CROP: GroupImageCrop = { x: 0, y: 0, size: 1 }

/** Every group's image is readable by any signed-in principal, a phone's credential included. */
const IMAGE_READ: ArtifactReadPolicy = { kind: 'signed-in' }

type ArtifactMethods = typeof artifactsCapability.methods
type PortMethod =
  | 'openUpload'
  | 'importUrl'
  | 'importTicket'
  | 'derive'
  | 'describe'
  | 'setOwned'
  | 'listOwned'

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
  readonly presets: readonly GroupLookPreset[]
  /** Offer a preset's shipped image over `ctx.peerBytes` (D613); null when it is not shipped. */
  readonly offerShippedAsset: (asset: string) => Promise<PeerBytesTicket | null>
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
  setFromPreset(groupId: string, presetId: string, caller: CapCaller): Promise<GroupImageSetResult>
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

  const tails = new Map<string, Promise<unknown>>()
  /** Run `work` after every earlier mutation of the same group has finished, whatever its outcome. */
  function exclusive<T>(groupId: string, work: () => Promise<T>): Promise<T> {
    const run = (tails.get(groupId) ?? Promise.resolve()).then(work, work)
    const tail = run.catch(() => undefined)
    tails.set(groupId, tail)
    void tail.then(() => {
      if (tails.get(groupId) === tail) tails.delete(groupId)
    })
    return run
  }

  /** The gate every call passes: an administrator, an existing group. Groups are administrator-owned until S2.6. */
  async function gate(groupId: string, caller: CapCaller, action: string): Promise<Target> {
    if (!caller.isAdmin) {
      logger.warn(`group image ${action} refused: the caller is not an administrator`, {
        meta: { groupId, by: caller.userId },
      })
      throw groupError('not-allowed')
    }
    const group = await deps.groups.getById(groupId)
    if (group === null || group.kind !== NOTIFIER_GROUP_KIND) {
      logger.warn(`group image ${action} refused: no such group`, {
        meta: { groupId, by: caller.userId },
      })
      throw groupError('not-found')
    }
    return group
  }

  async function writeImage(group: Target, image: GroupImage | null): Promise<void> {
    const { image: _old, ...rest } = group.config
    await deps.groups.upsert({
      ...group,
      config: image === null ? rest : { ...rest, image },
    })
  }

  /** Cut `crop` from the original, keep the original and the new square, write the config, drop the rest. */
  async function applyCrop(
    group: Target,
    originalId: string,
    crop: GroupImageCrop,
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
    await writeImage(group, image)
    await artifacts.setOwned({ owner, ids: [...idsOf(image)] })
    return { ok: true, image }
  }

  /**
   * A preset's shipped image. DEAD PATH until a preset names an `asset` and the file ships: no
   * preset does today, so every call answers `preset-has-no-image` (D1196).
   */
  async function fromPreset(
    groupId: string,
    presetId: string,
    caller: CapCaller,
  ): Promise<GroupImageSetResult> {
    const group = await gate(groupId, caller, 'preset')
    const preset = deps.presets.find((entry) => entry.id === presetId)
    if (preset === undefined) return refused('unknown-preset')
    if (preset.asset === undefined) return refused('preset-has-no-image')
    const ticket = await deps.offerShippedAsset(preset.asset)
    if (ticket === null) {
      logger.warn('group preset image is not shipped', { meta: { groupId, presetId } })
      return refused('preset-has-no-image')
    }
    const imported = await artifacts.importTicket({
      owner: groupImageOwner(groupId),
      read: IMAGE_READ,
      createdBy: caller.userId,
      ticket,
    })
    if (!imported.ok) return refused(imported.reason, imported.detail)
    return applyCrop(group, imported.artifact.id, WHOLE_IMAGE_CROP)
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
        return applyCrop(group, artifactId, crop)
      }),

    setCrop: (groupId, crop, caller) =>
      exclusive(groupId, async () => {
        const group = await gate(groupId, caller, 'crop')
        const current = groupImageOf(group)
        if (current === null) return refused('no-image')
        return applyCrop(group, current.original.artifactId, crop)
      }),

    setFromPreset: (groupId, presetId, caller) =>
      exclusive(groupId, () => fromPreset(groupId, presetId, caller)),

    clear: (groupId, caller) =>
      exclusive(groupId, async () => {
        const group = await gate(groupId, caller, 'clear')
        await writeImage(group, null)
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
