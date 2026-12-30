/**
 * The notification centre's media, in the hub `artifacts` store (planning#1404).
 *
 * The bytes are offered over `peerBytes` (D613) and imported by ticket, so no byte field crosses a
 * cap method and no path leaves the hub. The index (`NcArtifactIndex`) stays the one retention
 * authority: each artifact is committed under its own owner record, and releasing that record
 * (`setOwned(owner, [])`) is how a pruned or deleted row frees its body.
 *
 * Order, per artifact: import (staged) -> index row -> commit (`setOwned`). A staged body nobody
 * commits is swept by the hub after an hour, so a crash between the steps leaves nothing behind.
 * Every failure is logged with the camera and costs the notification its picture, never the
 * notification.
 */
import { randomUUID } from 'node:crypto'
import {
  type AddonPeerBytes,
  type ArtifactMime,
  ArtifactMimeSchema,
  type ArtifactOwner,
  type ArtifactReadPolicy,
  type IScopedLogger,
  type PeerBytesTicket,
} from '@dominevo/types'
import type { NcArtifactIndex, NcArtifactMaking, NcArtifactPublishMeta } from './artifact-index.js'
import type { NcArtifactReservation } from './footage-apart.js'
import { type ArtifactEndpoint, pickArtifactBaseUrl } from './link-endpoints.js'
import { mediaReadPolicy } from './media-read-policy.js'

/** The three `artifacts` cap methods the plane calls. */
export interface HubArtifactsApi {
  readonly importTicket: {
    mutate(input: {
      owner: ArtifactOwner
      read: ArtifactReadPolicy
      createdBy: string
      ticket: PeerBytesTicket
      placement: 'media'
      deviceId: number
      mime: ArtifactMime
      reservedId?: string
    }): Promise<
      | {
          readonly ok: true
          readonly artifact: { readonly id: string; readonly sizeBytes: number }
        }
      | { readonly ok: false; readonly reason: string; readonly detail?: string | undefined }
    >
  }
  readonly reserve: {
    mutate(input: {
      owner: ArtifactOwner
      read: ArtifactReadPolicy
      createdBy: string
      deviceId: number
      mime: ArtifactMime
      readyAtMs: number
      giveUpAtMs: number
    }): Promise<
      { readonly ok: true; readonly id: string } | { readonly ok: false; readonly reason: string }
    >
  }
  readonly giveUp: {
    mutate(input: { id: string; owner: ArtifactOwner }): Promise<{ readonly gaveUp: boolean }>
  }
  readonly setOwned: {
    mutate(input: { owner: ArtifactOwner; ids: string[] }): Promise<{
      readonly committed: readonly string[]
    }>
  }
  readonly mintLink: {
    mutate(input: {
      id: string
      ttlMs?: number
      maxUses?: number
    }): Promise<
      | { readonly ok: true; readonly url: string }
      | { readonly ok: false; readonly reason: 'unknown' | 'no-public-endpoint' }
    >
  }
}

/** What an indexed publish answers. `artifactId` is null when the body could not be filed. */
export interface NcArtifactPublication {
  readonly artifactId: string | null
}

/** The owner kind of every notification-centre media body. */
export const NC_MEDIA_OWNER_KIND = 'nc-media'

/** The `createdBy` of an import the centre made on its own. */
const NC_MEDIA_CREATOR = 'notification-center'

/** A link for a third party's one look at a body (the Home Assistant export, a recorder link). */
const EXPORT_LINK_TTL_MS = 24 * 3600_000
const EXPORT_LINK_MAX_USES = 5

const DEFAULT_ENDPOINT_CACHE_MS = 60_000

export interface NcHubArtifactPlaneDeps {
  readonly api: HubArtifactsApi
  readonly peerBytes: Pick<AddonPeerBytes, 'offerBuffer'>
  readonly index: Pick<NcArtifactIndex, 'record' | 'hold' | 'letGo'>
  /** The addon id the owner records are filed under. */
  readonly ownerAddonId: string
  readonly logger: IScopedLogger
  /** The ranked hub addresses, for the one link this plane does not mint through the store. */
  readonly listEndpoints: () => Promise<readonly ArtifactEndpoint[]>
  /**
   * The owners of the users a producer's rule delivers to (`meta.targetIds`). Absent on a node
   * that cannot read the target catalog: the body is then readable by the rule owner and
   * administrators only, and the plane says so.
   */
  readonly readersOfTargets?: (input: {
    readonly targetIds: readonly string[]
    readonly ruleId: string
    readonly deviceId: number | null
    readonly ownerUserId: string | undefined
  }) => Promise<readonly string[]>
  readonly now?: () => number
}

/**
 * Free the bodies of one owner record: `setOwned(owner, [])`. Free-standing so the index, which
 * the plane files its rows in, can hold it without holding the plane.
 */
export async function releaseNcMedia(
  deps: Pick<NcHubArtifactPlaneDeps, 'api' | 'ownerAddonId' | 'logger'>,
  ownerRecordId: string,
): Promise<boolean> {
  try {
    await deps.api.setOwned.mutate({
      owner: { addonId: deps.ownerAddonId, kind: NC_MEDIA_OWNER_KIND, recordId: ownerRecordId },
      ids: [],
    })
    return true
  } catch (err) {
    deps.logger.warn('notification media could not be released in the hub store', {
      meta: { ownerRecordId, error: String(err) },
    })
    return false
  }
}

export class NcHubArtifactPlane {
  private readonly now: () => number
  private cachedBaseUrl: string | null = null
  private cachedAt = 0

  constructor(private readonly deps: NcHubArtifactPlaneDeps) {
    this.now = deps.now ?? ((): number => Date.now())
  }

  private ownerOf(recordId: string): ArtifactOwner {
    return { addonId: this.deps.ownerAddonId, kind: NC_MEDIA_OWNER_KIND, recordId }
  }

  /**
   * An id for a body that is still being made (D1334): its readers are told when to come back
   * instead of "not found". Null when the hub gave none, which costs the head start and nothing else.
   */
  async reserve(
    mime: string,
    meta: NcArtifactPublishMeta,
    window: NcArtifactMaking,
  ): Promise<NcArtifactReservation | null> {
    const tags = meta.deviceId !== null ? { tags: { deviceId: meta.deviceId } } : {}
    const ownerRecordId = `ncm_${randomUUID()}`
    try {
      const readerUserIds = meta.readerUserIds ?? (await this.readersOf(meta, meta.targetIds))
      const reserved = await this.deps.api.reserve.mutate({
        owner: this.ownerOf(ownerRecordId),
        read: mediaReadPolicy([...readerUserIds, meta.ownerUserId]),
        createdBy: NC_MEDIA_CREATOR,
        deviceId: meta.deviceId ?? 0,
        mime: ArtifactMimeSchema.parse(mime),
        ...window,
      })
      if (!reserved.ok) {
        this.deps.logger.warn('notification media not announced: the hub store refused the id', {
          ...tags,
          meta: { kind: meta.kind, reason: reserved.reason },
        })
        return null
      }
      this.deps.index.hold({
        id: reserved.id,
        ...(meta.ruleId === undefined ? {} : { ruleId: meta.ruleId }),
        ...(meta.ownerUserId === undefined ? {} : { ownerUserId: meta.ownerUserId }),
        ...(meta.gateOwner === undefined ? {} : { gateOwner: meta.gateOwner }),
        readerUserIds,
        ...window,
      })
      return { artifactId: reserved.id, ownerRecordId }
    } catch (err) {
      this.deps.logger.warn('notification media not announced: the hub store did not answer', {
        ...tags,
        meta: { kind: meta.kind, error: String(err) },
      })
      return null
    }
  }

  /** The body of a reserved id will not come: whoever asks for it is told so. */
  async giveUp(
    { artifactId, ownerRecordId }: NcArtifactReservation,
    deviceId: number,
  ): Promise<void> {
    this.deps.index.letGo(artifactId)
    try {
      await this.deps.api.giveUp.mutate({ id: artifactId, owner: this.ownerOf(ownerRecordId) })
    } catch (err) {
      this.deps.logger.warn('notification media could not be given up: its id ends by itself', {
        tags: { deviceId },
        meta: { artifactId, error: String(err) },
      })
    }
  }

  /**
   * Store the bytes in the hub, file them in the index and commit them. Never throws.
   * `artifactId` is null when any step failed (and the body is released again).
   * With `reserved` the body is stored under the id its readers were already told.
   */
  async publishIndexed(
    bytes: Uint8Array,
    mime: string,
    meta: NcArtifactPublishMeta,
    reserved?: NcArtifactReservation,
  ): Promise<NcArtifactPublication> {
    const tags = meta.deviceId !== null ? { tags: { deviceId: meta.deviceId } } : {}
    const ownerRecordId = reserved?.ownerRecordId ?? `ncm_${randomUUID()}`
    const owner = this.ownerOf(ownerRecordId)
    const { readerUserIds: givenReaders, targetIds, ...indexMeta } = meta
    const storedMime = ArtifactMimeSchema.safeParse(mime)
    if (!storedMime.success) {
      this.deps.logger.warn('notification media not stored: the hub store takes no such type', {
        ...tags,
        meta: { kind: meta.kind, mime },
      })
      return { artifactId: null }
    }
    try {
      const readerUserIds = givenReaders ?? (await this.readersOf(meta, targetIds))
      const offer = await this.deps.peerBytes.offerBuffer({
        bytes: Buffer.from(bytes),
        contentType: mime,
        label: 'nc-media',
        ...(meta.deviceId !== null ? { deviceId: meta.deviceId } : {}),
      })
      if (offer.kind === 'refused') {
        this.deps.logger.warn('notification media could not be offered to the hub store', {
          ...tags,
          meta: { kind: meta.kind, code: offer.code, detail: offer.detail },
        })
        return { artifactId: null }
      }
      const imported = await this.deps.api.importTicket.mutate({
        owner,
        read: mediaReadPolicy([...readerUserIds, meta.ownerUserId]),
        createdBy: NC_MEDIA_CREATOR,
        ticket: offer.ticket,
        placement: 'media',
        deviceId: meta.deviceId ?? 0,
        mime: storedMime.data,
        ...(reserved === undefined ? {} : { reservedId: reserved.artifactId }),
      })
      if (!imported.ok) {
        this.deps.logger.warn('notification media refused by the hub store', {
          ...tags,
          meta: {
            kind: meta.kind,
            reason: imported.reason,
            detail: imported.detail,
            sizeBytes: bytes.byteLength,
          },
        })
        return { artifactId: null }
      }
      const id = imported.artifact.id
      const recorded = await this.deps.index.record({
        ...indexMeta,
        readerUserIds,
        id,
        mime,
        sizeBytes: imported.artifact.sizeBytes,
        ownerRecordId,
      })
      if (recorded === null) {
        await this.release(ownerRecordId)
        return { artifactId: null }
      }
      const committed = await this.deps.api.setOwned.mutate({ owner, ids: [id] })
      if (!committed.committed.includes(id)) {
        this.deps.logger.warn('notification media not committed in the hub store', {
          ...tags,
          meta: { kind: meta.kind, artifactId: id },
        })
        return { artifactId: null }
      }
      return { artifactId: id }
    } catch (err) {
      this.deps.logger.warn(
        'notification media publish failed — the notification goes without it',
        {
          ...tags,
          meta: { kind: meta.kind, error: String(err) },
        },
      )
      return { artifactId: null }
    }
  }

  private async readersOf(
    meta: NcArtifactPublishMeta,
    targetIds: readonly string[] | undefined,
  ): Promise<readonly string[]> {
    if (targetIds === undefined || targetIds.length === 0) return []
    const resolve = this.deps.readersOfTargets
    if (resolve === undefined) {
      this.deps.logger.warn('notification media readers: no target catalog on this node', {
        ...(meta.deviceId !== null ? { tags: { deviceId: meta.deviceId } } : {}),
        meta: { kind: meta.kind, ruleId: meta.ruleId },
      })
      return []
    }
    return resolve({
      targetIds,
      ruleId: meta.ruleId ?? '',
      deviceId: meta.deviceId,
      ownerUserId: meta.ownerUserId,
    })
  }

  /** Free the bodies of one owner record. True when they are gone, false when the hub did not answer. */
  release(ownerRecordId: string): Promise<boolean> {
    return releaseNcMedia(this.deps, ownerRecordId)
  }

  /**
   * A fresh public link for an artifact already in the store, for a caller that holds only the id
   * (the Home Assistant export). Null when the artifact or the public address is gone — rendered
   * as "no image right now", never as a broken link.
   */
  async mintUrl(artifactId: string): Promise<string | null> {
    try {
      const minted = await this.deps.api.mintLink.mutate({
        id: artifactId,
        ttlMs: EXPORT_LINK_TTL_MS,
        maxUses: EXPORT_LINK_MAX_USES,
      })
      return minted.ok ? minted.url : null
    } catch (err) {
      this.deps.logger.debug('artifact link mint failed', {
        meta: { artifactId, error: String(err) },
      })
      return null
    }
  }

  /**
   * Absolutize a path against the hub's public address, for a link this plane does not host but a
   * recipient still has to open (a recorder export download, served to a signed-in person).
   */
  async resolveExternalUrl(pathname: string): Promise<string | null> {
    const baseUrl = await this.resolveBaseUrl().catch(() => null)
    if (baseUrl === null) return null
    return `${baseUrl.replace(/\/+$/, '')}/${pathname.replace(/^\/+/, '')}`
  }

  private async resolveBaseUrl(): Promise<string | null> {
    if (this.cachedBaseUrl !== null && this.now() - this.cachedAt < DEFAULT_ENDPOINT_CACHE_MS) {
      return this.cachedBaseUrl
    }
    const picked = pickArtifactBaseUrl(await this.deps.listEndpoints())
    if (picked === null) {
      this.deps.logger.debug('no externally-reachable endpoint — links go out without a host')
      return null
    }
    this.cachedBaseUrl = picked
    this.cachedAt = this.now()
    return picked
  }
}
