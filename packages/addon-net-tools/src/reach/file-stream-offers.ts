/**
 * The node side of a file moved between a host reached from an agent and the hub (planning#1168),
 * as a node stream. The SFTP connection is made HERE, on the node the operator chose.
 *
 *   download  purpose `net-files-download`: the file is checked first (a refusal is the unary
 *             answer, no stream minted); once taken the node writes the bytes and half-closes.
 *   upload    purpose `net-files-upload`: the destination is opened first (`wx`, refused `exists`);
 *             once taken the node writes what arrives until EOF, then answers ONE JSON line on the
 *             reverse direction, `{"kind":"written","bytes":n}` or a refusal, and ends.
 *
 * Both exits are logged with the host and node tags, and the SFTP session is closed on every one.
 */
import type {
  AddonNodeStreams,
  IScopedLogger,
  NetReachStreamOfferResult,
  NetShareWriteMode,
  NodeStreamOffer,
  NodeStreamSession,
} from '@dominevo/types'
import { writtenAnswer } from '../shared/upload-answer.js'
import { leftoverMarkOf } from './save-part.js'
import { type ShareBackend, type ShareConnection, shareBackends } from './share-backend.js'

export const NET_FILES_DOWNLOAD_PURPOSE = 'net-files-download'
export const NET_FILES_UPLOAD_PURPOSE = 'net-files-upload'

const UNTAKEN_SLACK_MS = 1_000

export interface FileStreamOfferDeps {
  readonly logger: IScopedLogger
  readonly nodeId: string
  readonly nodeStreams: AddonNodeStreams | undefined
  readonly backend?: ShareBackend
  readonly now?: () => number
}

export interface FileStreamOfferInput {
  readonly hostId: string
  readonly connection: ShareConnection
  readonly path: string
  /** Upload only; absent means `create`. */
  readonly mode?: NetShareWriteMode
}

type Tags = {
  readonly hostId: string
  readonly nodeId: string
}

const noFacility: NetReachStreamOfferResult = {
  kind: 'refused',
  reason: 'failed',
  detail: 'this node has no node-streams facility; update it',
}

/** The timer that releases what an offer holds when nobody takes it. */
function onUntaken(
  deps: FileStreamOfferDeps,
  tags: Tags,
  offer: NodeStreamOffer,
  release: () => void,
): { readonly taken: () => void } {
  let isTaken = false
  const timer = setTimeout(
    () => {
      if (isTaken) return
      release()
      deps.logger.warn('net-reach: file stream offer was not taken, its SFTP session is closed', {
        tags,
        meta: { offerId: offer.offerId, purpose: offer.purpose },
      })
    },
    Math.max(0, offer.expiresAtMs - (deps.now ?? Date.now)()) + UNTAKEN_SLACK_MS,
  )
  timer.unref()
  return {
    taken: () => {
      isTaken = true
      clearTimeout(timer)
    },
  }
}

export async function offerDownloadStream(
  deps: FileStreamOfferDeps,
  input: FileStreamOfferInput,
): Promise<NetReachStreamOfferResult> {
  const { logger } = deps
  const tags: Tags = { hostId: input.hostId, nodeId: deps.nodeId }
  if (deps.nodeStreams === undefined) return noFacility
  const backend = deps.backend ?? shareBackends.resolve('sftp')
  const conn = input.connection
  // The path is a readable file BEFORE a stream exists: a refusal needs no cleanup.
  const stat = await backend.stat(conn, input.path)
  if (stat.kind !== 'file') {
    logger.warn('net-reach: file download refused before any stream', {
      tags,
      meta: { reason: stat.reason },
    })
    return stat
  }
  const offered = deps.nodeStreams.offer({
    purpose: NET_FILES_DOWNLOAD_PURPOSE,
    label: 'net-tools download',
    handler: (session) => {
      untaken.taken()
      void serveDownload(deps, tags, backend, conn, input.path, stat.size, session)
    },
  })
  if (offered.kind !== 'offer') {
    logger.warn('net-reach: file download offer refused', { tags, meta: { code: offered.code } })
    return { kind: 'refused', reason: 'failed', detail: `offer refused: ${offered.code}` }
  }
  // Nothing is held while the offer waits (the file is opened when it is taken).
  const untaken = onUntaken(deps, tags, offered.offer, () => undefined)
  logger.info('net-reach: file download offered', {
    tags,
    meta: { offerId: offered.offer.offerId, size: stat.size },
  })
  return { kind: 'offer', offer: offered.offer, name: stat.name, size: stat.size }
}

async function serveDownload(
  deps: FileStreamOfferDeps,
  tags: Tags,
  backend: ShareBackend,
  conn: ShareConnection,
  path: string,
  size: number,
  session: NodeStreamSession,
): Promise<void> {
  const { logger } = deps
  const wire = session.stream
  wire.on('error', () => undefined)
  const open = await backend.openRead(conn, path)
  if (open.kind !== 'stream') {
    logger.warn('net-reach: file download taken but the read could not open', {
      tags,
      meta: { reason: open.reason },
    })
    // No bytes: the hub sees the stream end short of the declared size.
    session.end('error')
    return
  }
  const { stream, close } = open
  let sent = 0
  let over = false
  const finish = (outcome: string): void => {
    if (over) return
    over = true
    stream.destroy()
    close()
    logger.info('net-reach: file download finished', {
      tags,
      meta: { outcome, sentBytes: sent, declaredBytes: size },
    })
  }
  stream.on('data', (chunk: Buffer) => {
    sent += chunk.length
    if (wire.write(chunk)) return
    stream.pause()
    wire.once('drain', () => stream.resume())
  })
  stream.once('end', () => {
    // Half-close: every byte is out, the hub's end of the file arrives as EOF.
    wire.end()
    finish('complete')
  })
  stream.once('error', () => {
    session.end('error')
    finish('read-error')
  })
  // The hub going away (the browser aborted, the node was lost) ends the read.
  void session.ended.then((end) => finish(`session-${end.reason}`))
}

export async function offerUploadStream(
  deps: FileStreamOfferDeps,
  input: FileStreamOfferInput,
): Promise<NetReachStreamOfferResult> {
  const { logger } = deps
  const tags: Tags = { hostId: input.hostId, nodeId: deps.nodeId }
  if (deps.nodeStreams === undefined) return noFacility
  const backend = deps.backend ?? shareBackends.resolve('sftp')
  const conn = input.connection
  // The destination first: no stream is minted for a write that cannot happen.
  const dest = await backend.openWrite(conn, input.path, input.mode ?? 'create', (left) =>
    logger.warn('net-reach: replace left a temporary copy behind', {
      tags,
      meta: { leftover: leftoverMarkOf(left) },
    }),
  )
  if (dest.kind !== 'stream') {
    logger.warn('net-reach: file upload refused before any stream', {
      tags,
      meta: { reason: dest.reason },
    })
    return dest
  }
  const release = (): void => {
    dest.stream.destroy()
    void dest.discard().finally(() => dest.close())
  }
  const offered = deps.nodeStreams.offer({
    purpose: NET_FILES_UPLOAD_PURPOSE,
    label: 'net-tools upload',
    handler: (session) => {
      untaken.taken()
      void serveUpload(deps, tags, dest, session)
    },
  })
  if (offered.kind !== 'offer') {
    release()
    logger.warn('net-reach: file upload offer refused', { tags, meta: { code: offered.code } })
    return { kind: 'refused', reason: 'failed', detail: `offer refused: ${offered.code}` }
  }
  const untaken = onUntaken(deps, tags, offered.offer, release)
  logger.info('net-reach: file upload offered', { tags, meta: { offerId: offered.offer.offerId } })
  return {
    kind: 'offer',
    offer: offered.offer,
    name: input.path.split('/').pop() ?? input.path,
    size: null,
  }
}

type WriteOpened = Extract<Awaited<ReturnType<ShareBackend['openWrite']>>, { kind: 'stream' }>

async function serveUpload(
  deps: FileStreamOfferDeps,
  tags: Tags,
  dest: WriteOpened,
  session: NodeStreamSession,
): Promise<void> {
  const { logger } = deps
  const wire = session.stream
  let bytes = 0
  const outcome = await new Promise<{ readonly ok: true } | { readonly ok: false; detail: string }>(
    (resolve) => {
      wire.on('data', (chunk: Buffer) => {
        bytes += chunk.length
        if (dest.stream.write(chunk)) return
        wire.pause()
        dest.stream.once('drain', () => wire.resume())
      })
      // EOF: the hub half-closed, the whole body is here. Done once the server took it all.
      wire.once('end', () => dest.stream.end(() => resolve({ ok: true })))
      dest.stream.once('error', (err: Error) => resolve({ ok: false, detail: err.message }))
      wire.once('error', (err: Error) => resolve({ ok: false, detail: err.message }))
      void session.ended.then((end) =>
        resolve({ ok: false, detail: `the session ended before EOF (${end.reason})` }),
      )
    },
  )
  const committed = outcome.ok ? await dest.commit() : null
  if (outcome.ok && committed?.kind === 'done') {
    dest.close()
    logger.info('net-reach: file upload finished', { tags, meta: { outcome: 'complete', bytes } })
    if (dest.lostAccess !== null)
      logger.warn('net-reach: a replace took a file away from someone who could read it', {
        tags,
        meta: { lostAccess: dest.lostAccess },
      })
    wire.end(`${JSON.stringify(writtenAnswer(bytes, dest.lostAccess))}\n`)
    return
  }
  const detail =
    outcome.ok === false
      ? outcome.detail
      : committed?.kind === 'refused'
        ? `the finished file could not be put in place: ${committed.reason}`
        : 'the finished file could not be put in place'
  logger.warn('net-reach: file upload failed part-way', {
    tags,
    meta: { bytes, detail },
  })
  dest.stream.destroy()
  // A file (or `.part`) this write created is partial: left behind, every retry would be refused `exists`.
  const leftover = await dest.discard()
  logger.info('net-reach: file upload partial file handled', {
    tags,
    meta: { leftover: leftover.kind },
  })
  dest.close()
  const refusal = { kind: 'refused', reason: 'failed', detail }
  if (wire.writable) wire.end(`${JSON.stringify(refusal)}\n`)
  else session.end('error')
}
