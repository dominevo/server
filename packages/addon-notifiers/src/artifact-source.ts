/**
 * Where a notifier gets the bytes (or a link) of a hub artifact it was handed by id.
 *
 * An attachment that names `artifactId` carries no URL and no path: the hub `artifacts` store is
 * the only place that knows where the body lives (planning#1404). A bytes target reads it through
 * `openRead` plus a `peerBytes` ticket (D613, same host, no HTTP self-fetch); a url target gets a
 * minted, short-lived public link. A body that is gone is a different answer from a store that
 * could not be reached, because the first drops the attachment and the second retries the send.
 */
import type { AddonPeerBytes, PeerBytesTicket } from '@dominevo/types'

/** The two `artifacts` cap methods a notifier calls. */
export interface ArtifactReadApi {
  readonly openRead: {
    mutate(input: { id: string }): Promise<
      | {
          readonly ok: true
          readonly ticket: PeerBytesTicket
          readonly mime: string
          readonly sizeBytes: number
        }
      | { readonly ok: false; readonly reason: 'unknown' | 'unavailable' }
    >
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

/** One minted link serves the target's own fetch plus a few retries and a client's range reads. */
const LINK_TTL_MS = 6 * 60 * 60 * 1000
const LINK_MAX_USES = 10

/** The artifact does not exist (any more): the attachment is dropped, the send goes on. */
export class ArtifactGoneError extends Error {
  constructor(readonly artifactId: string) {
    super('artifact is gone')
    this.name = 'ArtifactGoneError'
  }
}

/** The hub has no public address to mint a link on: a url target's attachment is dropped, the text goes. */
export class ArtifactNoEndpointError extends Error {
  constructor(readonly artifactId: string) {
    super('the hub has no public endpoint to mint a link on')
    this.name = 'ArtifactNoEndpointError'
  }
}

/** The artifact exists but could not be delivered now: the whole send fails and is retried. */
export class ArtifactUnavailableError extends Error {
  constructor(
    readonly artifactId: string,
    readonly detail: string,
  ) {
    super(detail)
    this.name = 'ArtifactUnavailableError'
  }
}

export interface ArtifactBytes {
  readonly bytes: Uint8Array
  readonly mime: string
}

export interface ArtifactSource {
  /** The body, read under `maxBytes`; refuses an artifact whose declared size is over it. */
  readBytes(id: string, maxBytes: number): Promise<ArtifactBytes>
  /** A public link a third party can fetch with no session. */
  mintLink(id: string): Promise<string>
}

export interface ArtifactSourceDeps {
  readonly artifacts: ArtifactReadApi
  readonly peerBytes: Pick<AddonPeerBytes, 'open'>
}

export function createArtifactSource(deps: ArtifactSourceDeps): ArtifactSource {
  return {
    async readBytes(id, maxBytes) {
      const opened = await deps.artifacts.openRead.mutate({ id })
      if (!opened.ok) {
        if (opened.reason === 'unknown') throw new ArtifactGoneError(id)
        throw new ArtifactUnavailableError(id, 'the artifact store could not serve the body')
      }
      if (opened.sizeBytes > maxBytes) {
        throw new ArtifactUnavailableError(
          id,
          `the artifact is ${opened.sizeBytes} bytes, over the ${maxBytes} byte cap`,
        )
      }
      const body = await deps.peerBytes.open(opened.ticket)
      if (body.kind === 'refused') {
        throw new ArtifactUnavailableError(id, `the body ticket was refused: ${body.code}`)
      }
      const chunks: Buffer[] = []
      let total = 0
      for await (const chunk of body.body.stream) {
        const piece = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
        total += piece.length
        if (total > maxBytes) {
          body.body.cancel('over the attachment cap')
          throw new ArtifactUnavailableError(id, `the body is over the ${maxBytes} byte cap`)
        }
        chunks.push(piece)
      }
      return { bytes: Buffer.concat(chunks), mime: opened.mime }
    },

    async mintLink(id) {
      const minted = await deps.artifacts.mintLink.mutate({
        id,
        ttlMs: LINK_TTL_MS,
        maxUses: LINK_MAX_USES,
      })
      if (minted.ok) return minted.url
      if (minted.reason === 'unknown') throw new ArtifactGoneError(id)
      throw new ArtifactNoEndpointError(id)
    },
  }
}
