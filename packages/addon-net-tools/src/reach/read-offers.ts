/**
 * The node side of a file opened, followed or downloaded: the whole file or one range of it, over the
 * transport the hub can take (a peer-bytes ticket on its own node, a node stream from another).
 *
 * The range is resolved here, against the size seen when the file is offered, and exactly that many bytes
 * leave: a file that grows meanwhile is not sent past its announced length, one that shrinks ends in a
 * cut stream, never in a short body that looks complete.
 */
import type {
  AddonNodeStreams,
  AddonPeerBytes,
  IScopedLogger,
  NetReachReadOfferResult,
  NetReachRefusal,
  NetReadRange,
  NetReadTransport,
} from '@dominevo/types'
import { resolveRange } from '../shared/byte-range.js'
import { fileStamp } from '../shared/file-stamp.js'
import { NET_FILES_DOWNLOAD_PURPOSE } from './file-stream-offers.js'
import type { ByteSpan } from './sftp.js'
import { type ShareBackend, type ShareConnection, refusalLogMeta } from './share-backend.js'

export interface ReadOfferDeps {
  readonly logger: IScopedLogger
  readonly nodeId: string
  readonly nodeStreams: AddonNodeStreams | undefined
  readonly peerBytes: AddonPeerBytes | undefined
  readonly backend: ShareBackend
}

export interface ReadOfferInput {
  readonly hostId: string
  readonly conn: ShareConnection
  readonly path: string
  readonly range: NetReadRange | null
  /** The range counts only while the file still has this stamp; otherwise the whole file is offered. */
  readonly onlyIfStamp: string | null
  readonly transport: NetReadTransport
}

/** What takes the bytes: a ticket's response or a node stream. */
interface ByteSink {
  write(chunk: Buffer): boolean
  onceDrained(listener: () => void): void
  /** Every byte is out. */
  end(): void
  /** The body cannot be completed: the reader must see it cut. */
  cut(): void
}

const failed = (detail: string): NetReachRefusal => ({ kind: 'refused', reason: 'failed', detail })

export async function offerRead(
  deps: ReadOfferDeps,
  input: ReadOfferInput,
): Promise<NetReachReadOfferResult> {
  const { logger, backend } = deps
  const { conn, path } = input
  const tags = { hostId: input.hostId, nodeId: deps.nodeId }
  // Readable BEFORE anything is offered: a refusal keeps its reason and needs no cleanup.
  const stat = await backend.stat(conn, path, { read: true })
  if (stat.kind !== 'file') {
    logger.warn('net-reach: file read refused before any offer', {
      tags,
      meta: refusalLogMeta(stat),
    })
    return stat
  }
  const { name, size, modifiedAt } = stat
  const asked =
    input.onlyIfStamp === null || input.onlyIfStamp === fileStamp(size, modifiedAt)
      ? input.range
      : null
  const part = asked === null ? null : resolveRange(asked, size)
  if (asked !== null && part === null) return { kind: 'unsatisfiable', size, modifiedAt }
  const span: ByteSpan =
    part === null
      ? { start: 0, length: size }
      : { start: part.start, length: part.end - part.start + 1 }
  const source = await offerSpan(deps, input, tags, span)
  if (source.kind === 'refused') {
    logger.warn('net-reach: file read offer refused', { tags, meta: refusalLogMeta(source) })
    return source
  }
  return { kind: 'offered', name, size, modifiedAt, ranges: true, part, source: source.source }
}

type Tags = { readonly hostId: string; readonly nodeId: string }
type OfferedSource = Extract<NetReachReadOfferResult, { kind: 'offered' }>['source']

async function offerSpan(
  deps: ReadOfferDeps,
  input: ReadOfferInput,
  tags: Tags,
  span: ByteSpan,
): Promise<{ readonly kind: 'source'; readonly source: OfferedSource } | NetReachRefusal> {
  const label = 'net-tools file read'
  if (input.transport === 'ticket') {
    if (deps.peerBytes === undefined) return failed('this node has no peer-bytes transport')
    const offer = await deps.peerBytes.offer({
      label,
      declaredBytes: span.length,
      handler: (_req, res) =>
        serveSpan(deps, input, tags, span, (gone) => {
          res.writeHead(200, {
            'content-type': 'application/octet-stream',
            'content-length': String(span.length),
          })
          res.once('close', () => gone('peer-closed'))
          return {
            write: (chunk) => res.write(chunk),
            onceDrained: (listener) => res.once('drain', listener),
            end: () => res.end(),
            cut: () => res.destroy(new Error('the file could not be read to its end')),
          }
        }),
    })
    return offer.kind === 'ticket'
      ? { kind: 'source', source: { transport: 'ticket', ticket: offer.ticket } }
      : failed(`offer refused: ${offer.code}`)
  }
  if (deps.nodeStreams === undefined)
    return failed('this node has no node-streams facility; update it')
  const offer = deps.nodeStreams.offer({
    purpose: NET_FILES_DOWNLOAD_PURPOSE,
    label,
    handler: (session) => {
      const wire = session.stream
      wire.on('error', () => undefined)
      return serveSpan(deps, input, tags, span, (gone) => {
        void session.ended.then((end) => gone(`session-${end.reason}`))
        return {
          write: (chunk) => wire.write(chunk),
          onceDrained: (listener) => wire.once('drain', listener),
          // Half-close: the hub's end of the file arrives as EOF.
          end: () => wire.end(),
          cut: () => session.end('error'),
        }
      })
    },
  })
  return offer.kind === 'offer'
    ? { kind: 'source', source: { transport: 'node-stream', offer: offer.offer } }
    : failed(`offer refused: ${offer.code}`)
}

/** Read `span` into the sink, no faster than it takes it (D447). Every exit closes the connection and is logged. */
async function serveSpan(
  deps: ReadOfferDeps,
  input: ReadOfferInput,
  tags: Tags,
  span: ByteSpan,
  openSink: (gone: (outcome: string) => void) => ByteSink,
): Promise<void> {
  let sent = 0
  let over = false
  let release = (): void => undefined
  const finish = (outcome: string): void => {
    if (over) return
    over = true
    release()
    deps.logger.info('net-reach: file read finished', {
      tags,
      meta: { outcome, start: span.start, sentBytes: sent, declaredBytes: span.length },
    })
  }
  const sink = openSink(finish)
  const open = await deps.backend.openRead(input.conn, input.path, span)
  if (open.kind !== 'stream') {
    sink.cut()
    return finish(`refused-${open.reason}`)
  }
  const { stream, close } = open
  release = () => {
    stream.destroy()
    close()
  }
  // The reader can leave while the file is being opened.
  if (over) return release()
  stream.on('data', (chunk: Buffer) => {
    sent += chunk.length
    if (sink.write(chunk)) return
    stream.pause()
    sink.onceDrained(() => stream.resume())
  })
  stream.once('end', () => {
    if (sent === span.length) {
      sink.end()
      finish('complete')
    } else {
      sink.cut()
      finish('short')
    }
  })
  stream.on('error', () => {
    if (over) return
    sink.cut()
    finish('read-error')
  })
}
