/**
 * The bytes of a file on a share, as one readable body whatever brings them: a peer-bytes ticket when the
 * hub reaches the machine itself, a node stream when another node does.
 */
import type { Readable } from 'node:stream'
import type { NetReadRange } from '@dominevo/types'
import type { FilesDataPlaneDeps } from './file-http.js'
import type { FileReadOffer } from './files-provider.js'

export interface FileBody {
  /** Its errors are always listened to, so a break before the caller listens is not a crash. */
  readonly stream: Readable
  /** The reader is done with it, or gone: the machine's connection is given up. */
  close(why: string): void
  /** Called with a reason when the far side ends before the stream does. */
  onLost(listener: (why: string) => void): void
}

export interface FileReadInput {
  readonly owner: string
  readonly hostId: string
  readonly shareId: string
  readonly path: string
  readonly range: NetReadRange | null
  readonly onlyIfStamp: string | null
}

type Offered = Extract<FileReadOffer, { kind: 'offered' }>

export interface FileBodyRefusal {
  readonly kind: 'refused'
  readonly reason: string
  readonly detail: string
}

export type FileBodyResult =
  | { readonly kind: 'body'; readonly offer: Offered; readonly body: FileBody }
  | Extract<FileReadOffer, { kind: 'unsatisfiable' }>
  | FileBodyRefusal

/** Any refusal as the plain one an HTTP answer carries. */
export const refusalOf = ({
  reason,
  detail,
}: {
  readonly reason: string
  readonly detail?: string
}): FileBodyRefusal => ({ kind: 'refused', reason, detail: detail ?? reason })

const refuse = (reason: string, detail: string): FileBodyRefusal => refusalOf({ reason, detail })

/** Which byte path serves a host, or the refusal when this hub lacks it. `remoteNodeId`: see `remoteNodeOf`. */
export function transportOf(
  deps: FilesDataPlaneDeps,
  remoteNodeId: string | null,
): 'ticket' | 'node-stream' | FileBodyRefusal {
  if (remoteNodeId === null)
    return deps.peerBytes === undefined
      ? refuse('no-byte-transport', 'this hub has no peer-bytes transport')
      : 'ticket'
  return deps.nodeStreams === undefined
    ? refuse('no-node-streams', 'this hub has no node-streams facility')
    : 'node-stream'
}

export async function openFileBody(
  deps: FilesDataPlaneDeps,
  transport: 'ticket' | 'node-stream',
  input: FileReadInput,
): Promise<FileBodyResult> {
  const offer = await deps.files.offerRead({ ...input, transport })
  if (offer.kind === 'refused') return refusalOf(offer)
  if (offer.kind === 'unsatisfiable') return offer
  const { source } = offer
  const lost = (reason: string, code: string, detail: string): FileBodyRefusal => {
    deps.logger.warn('net-files: the offered file could not be opened', {
      tags: { hostId: input.hostId, nodeId: offer.reachNodeId },
      meta: { transport: source.transport, code },
    })
    return refuse(reason, detail)
  }
  if (source.transport === 'ticket') {
    if (deps.peerBytes === undefined) return lost('failed', 'no-byte-transport', 'no peer-bytes')
    const opened = await deps.peerBytes.open(source.ticket)
    if (opened.kind !== 'body') return lost('failed', opened.code, opened.code)
    const { body } = opened
    body.stream.on('error', () => undefined)
    return {
      kind: 'body',
      offer,
      // A cut ticket body surfaces as an error of its own stream.
      body: { stream: body.stream, close: (why) => body.cancel(why), onLost: () => undefined },
    }
  }
  if (deps.nodeStreams === undefined) return lost('failed', 'no-node-streams', 'no node streams')
  const opened = await deps.nodeStreams.open(source.offer)
  if (opened.kind !== 'session') return lost(opened.code, opened.code, opened.detail)
  const { session } = opened
  session.stream.on('error', () => undefined)
  return {
    kind: 'body',
    offer,
    body: {
      stream: session.stream,
      close: () => session.end('closed-local'),
      onLost: (listener) => void session.ended.then((end) => listener(`session-${end.reason}`)),
    },
  }
}
