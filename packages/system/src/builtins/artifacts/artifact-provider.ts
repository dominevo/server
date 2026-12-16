import {
  ARTIFACT_ID_PATTERN,
  ARTIFACT_MAX_BYTES,
  ARTIFACT_MAX_PER_OWNER,
  type AddonPeerBytes,
  type ArtifactOwner,
  type ArtifactReadPolicy,
  type ArtifactStoreResult,
  type IArtifactsProvider,
  type IScopedLogger,
  type PeerBytesTicket,
} from '@dominevo/types'
import { readCapped } from './artifact-read-capped.js'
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
    importTicket: async ({ owner, read, createdBy, ticket }) => {
      const taken = await takeTicket(ticket)
      return Buffer.isBuffer(taken)
        ? keep(owner, read, { userId: createdBy, isAdmin: true }, taken)
        : taken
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
