import {
  ARTIFACT_ID_PATTERN,
  ARTIFACT_LINK_PLANE_PREFIX,
  ARTIFACT_MAX_BYTES,
  ARTIFACT_VIDEO_MAX_BYTES,
  ARTIFACT_MAX_PER_OWNER,
  type AddonPeerBytes,
  type ArtifactMime,
  type ArtifactOwner,
  type ArtifactReadPolicy,
  type ArtifactStoreResult,
  type IArtifactsProvider,
  type IScopedLogger,
  type PeerBytesOfferResult,
  type PeerBytesTicket,
} from '@dominevo/types'
import { readCapped } from './artifact-read-capped.js'
import type { ArtifactMediaFiles } from './artifact-media-files.js'
import { normalizeImage } from './artifact-image.js'
import { actorOf, type ArtifactActor, type ArtifactService } from './artifact-service.js'
import type { ArtifactUploadTickets } from './artifact-tickets.js'
import { importFromUrl, type UrlImportDeps } from './artifact-url-import.js'
import { ARTIFACT_UPLOAD_SEGMENT } from './artifact-plane.js'

export interface ArtifactProviderDeps {
  readonly service: ArtifactService
  readonly tickets: ArtifactUploadTickets
  readonly logger: IScopedLogger
  /** Absent where the kernel offers no peer-bytes facility: `importTicket` then refuses. */
  readonly peerBytes: AddonPeerBytes | undefined
  readonly url?: UrlImportDeps
  /** Where `media` bodies are received; absent where the hub has no `artifacts` location. */
  readonly media?: ArtifactMediaFiles
  /**
   * The hub's public endpoint origin (`local-network` role `publicEndpoint`), or null when it has
   * none. A minted link is built on it and on nothing else, never on loopback.
   */
  readonly publicOrigin?: () => Promise<string | null>
  /**
   * Whether device-manager holds a tombstone for the device (D865). A failed read answers false and
   * is logged by the reader: the import then proceeds, and the removal hook sweeps it later.
   */
  readonly isDeviceDeleted?: (deviceId: number) => Promise<boolean>
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
  '::1',
  '0.0.0.0',
])

/** The origin a link may be built on: an http(s) URL whose host is not loopback. */
export function linkOriginOf(origin: string | null): string | null {
  if (origin === null) return null
  try {
    const url = new URL(origin)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (LOOPBACK_HOSTS.has(url.hostname) || url.hostname.startsWith('127.')) return null
    return url.origin
  } catch {
    return null
  }
}

async function offerBody(
  peerBytes: AddonPeerBytes,
  contentType: string,
  bytes: Buffer | null,
  label: string,
  tags: { readonly deviceId?: number },
): Promise<PeerBytesOfferResult | null> {
  if (bytes === null) return null
  return peerBytes.offerBuffer({ bytes, contentType, label, ...tags })
}

export function createArtifactsProvider(deps: ArtifactProviderDeps): IArtifactsProvider {
  const keep = async (
    owner: ArtifactOwner,
    read: ArtifactReadPolicy,
    actor: ArtifactActor,
    bytes: Buffer,
  ): Promise<ArtifactStoreResult> => {
    const image = await normalizeImage(bytes)
    if (!image.ok) {
      return {
        ok: false,
        reason: image.reason,
        ...(image.detail !== undefined ? { detail: image.detail } : {}),
      }
    }
    return deps.service.store({ owner, read, actor, image: image.image })
  }

  const takeTicket = async (ticket: PeerBytesTicket): Promise<Buffer | ArtifactStoreResult> => {
    if (deps.peerBytes === undefined) {
      return { ok: false, reason: 'ticket-refused', detail: 'no peer-bytes facility' }
    }
    const opened = await deps.peerBytes.open(ticket)
    if (opened.kind === 'refused') {
      return { ok: false, reason: 'ticket-refused', detail: opened.code }
    }
    const declared = opened.body.declaredBytes
    if (declared !== null && declared > ARTIFACT_MAX_BYTES) {
      opened.body.cancel('artifact too large')
      return { ok: false, reason: 'too-large' }
    }
    const bytes = await readCapped(opened.body.stream, 'destroy')
    return bytes ?? { ok: false, reason: 'too-large' }
  }

  const importMedia = async (input: {
    readonly owner: ArtifactOwner
    readonly read: ArtifactReadPolicy
    readonly actor: ArtifactActor
    readonly ticket: PeerBytesTicket
    readonly deviceId: number | undefined
    readonly mime: ArtifactMime | undefined
    readonly reservedId: string | undefined
  }): Promise<ArtifactStoreResult> => {
    const { deviceId } = input
    if (deviceId === undefined) return { ok: false, reason: 'device-required' }
    const tags = { tags: { deviceId } }
    if (deps.isDeviceDeleted !== undefined && (await deps.isDeviceDeleted(deviceId))) {
      deps.logger.info('artifact media import refused: device was deleted', { ...tags })
      return { ok: false, reason: 'device-removed' }
    }
    if (deps.media === undefined || deps.peerBytes === undefined) {
      return { ok: false, reason: 'media-unavailable' }
    }
    // Cheap refusals first: nothing is streamed for an owner that cannot take it.
    if (!(await deps.service.mayAttach(input.owner, input.actor))) {
      return { ok: false, reason: 'not-yours' }
    }
    if ((await deps.service.countOwned(input.owner)) >= ARTIFACT_MAX_PER_OWNER) {
      return { ok: false, reason: 'too-many-for-owner' }
    }
    const { reservedId } = input
    if (
      reservedId !== undefined &&
      (await deps.service.reservations.open(reservedId, input.owner, deviceId)) === null
    ) {
      deps.logger.info('artifact media import refused: its id is not open for it', {
        ...tags,
        meta: { id: reservedId, owner: input.owner },
      })
      return { ok: false, reason: 'reservation-closed' }
    }
    const opened = await deps.peerBytes.open(input.ticket)
    if (opened.kind === 'refused') {
      deps.logger.info('artifact media import refused: ticket', {
        ...tags,
        meta: { code: opened.code, detail: opened.detail },
      })
      return { ok: false, reason: 'ticket-refused', detail: opened.code }
    }
    const declared = opened.body.declaredBytes
    if (declared !== null && declared > ARTIFACT_VIDEO_MAX_BYTES) {
      opened.body.cancel('artifact too large')
      return { ok: false, reason: 'too-large' }
    }
    const received = await deps.media.receive(deviceId, opened.body.stream, input.mime)
    if (!received.ok) {
      opened.body.cancel('artifact refused')
      deps.logger.info('artifact media import refused: body', {
        ...tags,
        meta: {
          reason: received.reason,
          ...(received.detail !== undefined ? { detail: received.detail } : {}),
        },
      })
      return {
        ok: false,
        reason: received.reason,
        ...(received.detail !== undefined ? { detail: received.detail } : {}),
      }
    }
    return deps.service.storeMedia({
      owner: input.owner,
      read: input.read,
      actor: input.actor,
      deviceId,
      body: received.body,
      ...(reservedId !== undefined ? { reservedId } : {}),
    })
  }

  return {
    openUpload: async ({ owner, read, userId, caller }) => {
      const actor = actorOf(caller)
      // A person uploads as themselves; only an administrator or an addon names another.
      const uploader = actor.isAdmin
        ? (userId ?? (caller === undefined ? undefined : actor.userId))
        : actor.userId
      if (uploader === undefined) return { ok: false, reason: 'user-required' }
      if (!(await deps.service.mayAttach(owner, actor))) return { ok: false, reason: 'not-yours' }
      if ((await deps.service.countOwned(owner)) >= ARTIFACT_MAX_PER_OWNER) {
        return { ok: false, reason: 'too-many-for-owner' }
      }
      const minted = deps.tickets.mint({ owner, read, userId: uploader })
      return {
        ok: true,
        ticket: minted.id,
        path: `${ARTIFACT_UPLOAD_SEGMENT}/${minted.id}`,
        expiresAt: minted.expiresAt,
      }
    },
    importUrl: async ({ owner, read, url, caller }) => {
      const actor = actorOf(caller)
      const fetched = await importFromUrl(url, deps.url)
      if (!fetched.ok) {
        deps.logger.info('artifact url import refused', {
          meta: { owner, reason: fetched.reason, detail: fetched.detail },
        })
        return fetched
      }
      return keep(owner, read, actor, fetched.bytes)
    },
    importTicket: async ({
      owner,
      read,
      createdBy,
      ticket,
      placement,
      deviceId,
      mime,
      reservedId,
    }) => {
      const actor: ArtifactActor = { userId: createdBy, isAdmin: true }
      if (placement === 'media') {
        return importMedia({ owner, read, actor, ticket, deviceId, mime, reservedId })
      }
      // Only a `media` body is reserved: a config image never fills one.
      if (reservedId !== undefined) return { ok: false, reason: 'reservation-closed' }
      const taken = await takeTicket(ticket)
      return Buffer.isBuffer(taken) ? keep(owner, read, actor, taken) : taken
    },
    reserve: async (input) => {
      if (deps.isDeviceDeleted !== undefined && (await deps.isDeviceDeleted(input.deviceId))) {
        deps.logger.info('artifact reservation refused: device was deleted', {
          tags: { deviceId: input.deviceId },
        })
        return { ok: false, reason: 'device-removed' }
      }
      const id = await deps.service.reservations.reserve(input)
      return id === null ? { ok: false, reason: 'bad-window' } : { ok: true, id }
    },
    giveUp: async ({ id, owner }) => ({ gaveUp: await deps.service.giveUpReservation(id, owner) }),
    openRead: async ({ id }) => {
      const row = await deps.service.describe(ARTIFACT_ID_PATTERN.test(id) ? id : '')
      if (row === null) return { ok: false, reason: 'unknown' }
      if (deps.peerBytes === undefined) return { ok: false, reason: 'unavailable' }
      const label = 'artifact'
      const tags = row.deviceId !== undefined ? { deviceId: row.deviceId } : {}
      const path = await deps.service.mediaPath(row)
      const offered =
        path !== null
          ? await deps.peerBytes.offerFile({ path, contentType: row.mime, label, ...tags })
          : await offerBody(
              deps.peerBytes,
              row.mime,
              await deps.service.readRowBytes(row),
              label,
              tags,
            )
      if (offered === null || offered.kind === 'refused') {
        deps.logger.warn('artifact openRead refused', {
          ...(row.deviceId !== undefined ? { tags: { deviceId: row.deviceId } } : {}),
          meta: { id, code: offered === null ? 'bytes-gone' : offered.code },
        })
        return { ok: false, reason: offered === null ? 'unknown' : 'unavailable' }
      }
      return { ok: true, ticket: offered.ticket, mime: row.mime, sizeBytes: row.sizeBytes }
    },
    mintLink: async ({ id, ttlMs, maxUses, caller }) => {
      const origin = linkOriginOf(
        deps.publicOrigin === undefined ? null : await deps.publicOrigin(),
      )
      if (origin === null) return { ok: false, reason: 'no-public-endpoint' }
      const minted = await deps.service.mintLink({
        id,
        actor: actorOf(caller),
        ...(ttlMs !== undefined ? { ttlMs } : {}),
        ...(maxUses !== undefined ? { maxUses } : {}),
      })
      if (minted === null) return { ok: false, reason: 'unknown' }
      return {
        ok: true,
        url: `${origin}/addon/artifacts/${ARTIFACT_LINK_PLANE_PREFIX}/${minted.ticket}`,
        expiresAt: minted.expiresAt,
        maxUses: minted.maxUses,
      }
    },
    derive: ({ sourceId, transform, read, caller }) =>
      deps.service.derive({
        sourceId,
        transform,
        actor: actorOf(caller),
        ...(read !== undefined ? { read } : {}),
      }),
    describe: ({ id }) => deps.service.describe(ARTIFACT_ID_PATTERN.test(id) ? id : ''),
    setOwned: ({ owner, ids, caller }) => deps.service.setOwned(owner, ids, actorOf(caller)),
    listOwned: async ({ owner }) => [...(await deps.service.listOwned(owner))],
  }
}
