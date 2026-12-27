/**
 * The poster of a notification, in the hub's `artifacts` store (`GET /addon/artifacts/a/<id>`).
 *
 * Import (staged) -> the row notes the id -> commit. A staged body nobody commits is swept by the
 * hub after an hour, so a stop between the steps leaves nothing behind. A committed one lives until
 * this addon releases it. A failure costs the notification its picture, never the notification.
 */
import {
  type AddonPeerBytes,
  ARTIFACT_MAX_BYTES,
  type ArtifactMime,
  type ArtifactOwner,
  type ArtifactReadPolicy,
  type PeerBytesTicket,
} from '@dominevo/types'
import type { StoredPoster } from './record-kinds.js'

const READY_OWNER_KIND = 'ready-poster'
const ADDON_ID = 'media-library'

export interface PosterArtifactsApi {
  readonly importTicket: {
    mutate(input: {
      owner: ArtifactOwner
      read: ArtifactReadPolicy
      createdBy: string
      ticket: PeerBytesTicket
      placement: 'media'
      deviceId: number
      mime: ArtifactMime
    }): Promise<
      | { readonly ok: true; readonly artifact: { readonly id: string } }
      | { readonly ok: false; readonly reason: string }
    >
  }
  readonly setOwned: {
    mutate(input: {
      owner: ArtifactOwner
      ids: string[]
    }): Promise<{ readonly committed: readonly string[] }>
  }
}

export interface PosterDeps {
  /** The bytes of a title's poster; `null` when it has none that can be loaded. */
  readonly load: (
    itemId: string,
  ) => Promise<{ readonly bytes: Buffer; readonly mime: ArtifactMime } | null>
  readonly peerBytes: Pick<AddonPeerBytes, 'offerBuffer'> | undefined
  readonly api: PosterArtifactsApi
  /** What the store files them under; `ready-poster` when absent. */
  readonly ownerKind?: string
}

/** `why`: there is no picture this time. The caller says it, once per reason. */
export type PosterFiled =
  | { readonly id: string }
  | { readonly why: string; readonly detail?: string | undefined }

export class ReadyPosters {
  private readonly ownerKind: string

  constructor(private readonly deps: PosterDeps) {
    this.ownerKind = deps.ownerKind ?? READY_OWNER_KIND
  }

  /**
   * Files the poster for these readers (`null`: any signed-in person). `note` stores its id before it
   * is committed, and again once it is; `kept` are the ones the occurrence has already.
   */
  async file(
    occurrenceId: string,
    itemId: string,
    readers: readonly string[] | null,
    kept: readonly StoredPoster[],
    note: (poster: StoredPoster) => Promise<void>,
  ): Promise<PosterFiled> {
    const without = (why: string, detail?: string): PosterFiled => ({ why, detail })
    try {
      const image = await this.deps.load(itemId)
      if (image === null) return without('no-poster')
      if (image.bytes.length > ARTIFACT_MAX_BYTES) return without('too-large')
      const offer = await this.deps.peerBytes?.offerBuffer({
        bytes: image.bytes,
        contentType: image.mime,
        label: this.ownerKind,
      })
      if (offer === undefined) return without('no-peer-bytes')
      if (offer.kind === 'refused') return without('offer-refused', offer.code)
      const owner = this.ownerOf(occurrenceId)
      const stored = await this.deps.api.importTicket.mutate({
        owner,
        read: readers === null ? { kind: 'signed-in' } : { kind: 'users', userIds: [...readers] },
        createdBy: ADDON_ID,
        ticket: offer.ticket,
        placement: 'media',
        deviceId: 0,
        mime: image.mime,
      })
      if (!stored.ok) return without('store-refused', stored.reason)
      const { id } = stored.artifact
      const poster = { artifactId: id, readers: readers === null ? null : [...readers] }
      await note({ ...poster, committed: false })
      const { committed } = await this.deps.api.setOwned.mutate({
        owner,
        ids: [...kept.map(({ artifactId }) => artifactId), id],
      })
      if (!committed.includes(id)) return without('not-committed')
      await note({ ...poster, committed: true })
      return { id }
    } catch (error: unknown) {
      return without('failed', String(error))
    }
  }

  /** Frees the posters of an occurrence, but for `kept`. */
  async release(occurrenceId: string, kept: readonly StoredPoster[] = []): Promise<void> {
    await this.deps.api.setOwned.mutate({
      owner: this.ownerOf(occurrenceId),
      ids: kept.map((poster) => poster.artifactId),
    })
  }

  private ownerOf(recordId: string): ArtifactOwner {
    return { addonId: ADDON_ID, kind: this.ownerKind, recordId }
  }
}
