/**
 * One file's bytes from a share to another share, through the hub (planning#1182). The hub is an
 * end of every stream and never holds a file:
 *
 *              | from the hub's own node                  | from an agent
 *   source     | reach.shareOfferFile → peerBytes.open    | reach.shareOfferDownloadStream → nodeStreams.open
 *   sink       | peerBytes.offer → reach.shareWriteFromTicket | reach.shareOfferUploadStream → nodeStreams.open
 *
 * Order: the source is OFFERED first (its refusal and its size), then the sink; the source is
 * OPENED only when the sink is ready to take it, so a destination that refuses never costs a byte.
 * Every chunk honours write()/drain (D447). An aborted copy (cancel, a cut, a size that moved) never
 * sends EOF: the sink session ends in error, or the ticket body is destroyed, and the node discards
 * the partial file.
 */
import type { Readable } from 'node:stream'
import {
  type AddonNodeStreams,
  type AddonPeerBytes,
  type IScopedLogger,
  type NetReachRefusal,
  type NetReachWrittenResult,
  type NetShareRoute,
  type NetShareWriteMode,
  type NetTransferFailureReason,
  type NodeStreamRefusalCode,
  type PeerBytesHandlerResponse,
  type PeerBytesTicket,
  NetTransferFailureReasonSchema,
} from '@dominevo/types'
import type { ReachPort } from '../reach-port.js'
import { TRANSFER_CANCEL_SINK_WAIT_MS, TRANSFER_IDLE_MS } from './limits.js'

/** A file on a share, and the node its connection is made from. */
export interface PipePlace {
  readonly hostId: string
  readonly reachNodeId: string
  readonly route: NetShareRoute
  /** Resolved against the share's start folder. */
  readonly path: string
}

export interface PipeEnvironment {
  readonly reach: ReachPort
  readonly peerBytes: AddonPeerBytes | undefined
  readonly nodeStreams: AddonNodeStreams | undefined
  /** The host part of this process's node id: tickets work only on it. */
  readonly ownNodeId: string
  readonly logger: IScopedLogger
  /** Test seam; default {@link TRANSFER_IDLE_MS}. */
  readonly idleMs?: number
}

export interface PipeRequest {
  readonly source: PipePlace
  readonly sink: PipePlace
  readonly mode: NetShareWriteMode
  readonly signal: AbortSignal
  /** Bytes moved so far, for progress. */
  readonly onBytes: (total: number) => void
}

export type PipeFailure = {
  readonly kind: 'failed'
  readonly reason: NetTransferFailureReason
  readonly detail: string
  /** What became of a half-written file: the sink was asked to drop it. `null`: none was started. */
  readonly partial: 'removed' | 'left' | 'unknown' | null
  readonly bytes: number
  /** The transport had no room (sessions or tickets exhausted): worth asking again later. */
  readonly pressure: boolean
}

export type PipeResult =
  | { readonly kind: 'written'; readonly bytes: number; readonly size: number }
  | {
      readonly kind: 'cancelled'
      readonly partial: 'removed' | 'unknown' | null
      readonly bytes: number
    }
  | PipeFailure

const PRESSURE_CODES: ReadonlySet<string> = new Set([
  'node-sessions-exhausted',
  'sessions-exhausted',
  'offer-exhausted',
])

const failure = (
  reason: NetTransferFailureReason,
  detail: string,
  extra: Partial<Pick<PipeFailure, 'partial' | 'bytes' | 'pressure'>> = {},
): PipeFailure => ({
  kind: 'failed',
  reason,
  detail,
  partial: extra.partial ?? null,
  bytes: extra.bytes ?? 0,
  pressure: extra.pressure ?? false,
})

/** A node's refusal as the failure it is. */
export function failureOfRefusal(refusal: NetReachRefusal): PipeFailure {
  return failure(
    refusal.reason,
    refusal.reason === 'host-key-changed' ? 'the host key changed' : refusal.detail,
  )
}

const openFailure = (code: NodeStreamRefusalCode | string, detail: string): PipeFailure =>
  failure(
    code === 'node-offline' ? 'node-offline' : PRESSURE_CODES.has(code) ? 'busy' : 'failed',
    `${code}: ${detail}`,
    { pressure: PRESSURE_CODES.has(code) },
  )

/** The node's one-line answer after an upload's EOF: `{"kind":"written","bytes":n}` or a refusal. */
export function parseUploadAnswer(text: string): {
  reason: string
  bytes?: number
} {
  const line = text.split('\n')[0] ?? ''
  try {
    const parsed: unknown = JSON.parse(line)
    if (typeof parsed === 'object' && parsed !== null) {
      const kind = 'kind' in parsed ? parsed.kind : undefined
      if (kind === 'written' && 'bytes' in parsed && typeof parsed.bytes === 'number')
        return { reason: 'written', bytes: parsed.bytes }
      if (kind === 'refused' && 'reason' in parsed && typeof parsed.reason === 'string')
        return { reason: parsed.reason }
    }
  } catch {
    // falls through: no usable answer
  }
  return { reason: 'failed' }
}

/** What a sink takes bytes through: a ticket body on the hub, or a node stream. */
interface SinkWriter {
  write(chunk: Buffer): boolean
  onDrain(listener: () => void): void
  /** All bytes are in: the sink finishes. */
  end(): void
  /** Never EOF: the sink discards what it has. */
  abort(cause: Error): void
}

type PumpEnd =
  | { readonly kind: 'complete'; readonly bytes: number }
  | { readonly kind: 'cancelled'; readonly bytes: number }
  | { readonly kind: 'idle'; readonly bytes: number }
  | { readonly kind: 'short'; readonly bytes: number; readonly detail: string }
  | { readonly kind: 'longer'; readonly bytes: number }

/**
 * Move `source` into `sink` until `expected` bytes, honouring backpressure. A source that ends
 * short or breaks is `short` (a cut file), one that runs past the offer is `longer` (the file grew).
 */
function pump(
  source: Readable,
  sink: SinkWriter,
  expected: number,
  request: PipeRequest,
  idleMs: number,
): Promise<PumpEnd> {
  return new Promise<PumpEnd>((resolve) => {
    let bytes = 0
    let over = false
    let idle: ReturnType<typeof setTimeout> | null = null
    const finish = (end: PumpEnd): void => {
      if (over) return
      over = true
      if (idle !== null) clearTimeout(idle)
      resolve(end)
    }
    const tick = (): void => {
      if (idle !== null) clearTimeout(idle)
      idle = setTimeout(() => finish({ kind: 'idle', bytes }), idleMs)
    }
    if (request.signal.aborted) return finish({ kind: 'cancelled', bytes })
    request.signal.addEventListener('abort', () => finish({ kind: 'cancelled', bytes }), {
      once: true,
    })
    tick()
    source.on('data', (chunk: Buffer) => {
      if (over) return
      bytes += chunk.length
      request.onBytes(bytes)
      tick()
      if (bytes > expected) return finish({ kind: 'longer', bytes })
      if (sink.write(chunk)) return
      source.pause()
      sink.onDrain(() => {
        tick()
        source.resume()
      })
    })
    source.once('end', () =>
      finish(
        bytes === expected
          ? { kind: 'complete', bytes }
          : {
              kind: 'short',
              bytes,
              detail: `the source ended after ${bytes} of ${expected} bytes`,
            },
      ),
    )
    source.once('error', (err: Error) => finish({ kind: 'short', bytes, detail: err.message }))
    source.once('close', () =>
      finish({
        kind: 'short',
        bytes,
        detail: 'the source closed before its end',
      }),
    )
    // The body arrives paused, and a `data` listener does not start a paused stream.
    source.resume()
  })
}

interface OpenedSource {
  readonly stream: Readable
  /** Give the source up; idempotent. */
  readonly cancel: () => void
}

interface SourceOffer {
  readonly size: number
  readonly open: () => Promise<OpenedSource | PipeFailure>
}

/** The source: its refusal and size come first, no byte is pulled until `open`. */
async function offerSource(
  env: PipeEnvironment,
  place: PipePlace,
): Promise<SourceOffer | PipeFailure> {
  if (place.reachNodeId === env.ownNodeId) {
    const offered = await env.reach.shareOfferFile(place.reachNodeId, place.route, place.path)
    if (offered.kind === 'refused') return failureOfRefusal(offered)
    const { peerBytes } = env
    if (peerBytes === undefined) return failure('failed', 'this hub has no peer-bytes transport')
    return {
      size: offered.size,
      open: async () => {
        let opened: Awaited<ReturnType<typeof peerBytes.open>>
        try {
          opened = await peerBytes.open(offered.ticket)
        } catch (err) {
          return failure(
            'stream-cut',
            `the source closed before its first byte: ${err instanceof Error ? err.message : String(err)}`,
          )
        }
        if (opened.kind !== 'body') return failure('failed', `source refused: ${opened.code}`)
        return {
          stream: opened.body.stream,
          cancel: () => opened.body.cancel('transfer aborted'),
        }
      },
    }
  }
  const offered = await env.reach.shareOfferDownloadStream(
    place.reachNodeId,
    place.hostId,
    place.route,
    place.path,
  )
  if (offered.kind === 'refused') return failureOfRefusal(offered)
  const { nodeStreams } = env
  if (nodeStreams === undefined) return failure('failed', 'this hub has no node-streams facility')
  const { size } = offered
  if (size === null) return failure('failed', 'the node did not say how big the file is')
  return {
    size,
    open: async () => {
      const opened = await nodeStreams.open(offered.offer)
      if (opened.kind !== 'session') return openFailure(opened.code, opened.detail)
      const { session } = opened
      session.stream.on('error', () => undefined)
      return { stream: session.stream, cancel: () => session.end('error') }
    },
  }
}

const abortError = (why: string): Error => new Error(`transfer ${why}`)

/** Copy one file. Never throws: every way it can end is a {@link PipeResult}. */
export async function pipeFile(env: PipeEnvironment, request: PipeRequest): Promise<PipeResult> {
  const offer = await offerSource(env, request.source)
  if ('kind' in offer) return offer
  return request.sink.reachNodeId === env.ownNodeId
    ? pipeToHub(env, request, offer)
    : pipeToNode(env, request, offer)
}

/** Turn how a pump ended into the item's result; `sinkAnswer` is the sink's own word, awaited. */
async function settle(
  end: PumpEnd,
  size: number,
  waitSink: () => Promise<{
    readonly written: number | null
    readonly refusal: PipeFailure | null
  }>,
  abortSink: (cause: Error) => void,
  cancelSource: () => void,
): Promise<PipeResult> {
  if (end.kind === 'complete') {
    const answer = await waitSink()
    if (answer.refusal !== null) return { ...answer.refusal, bytes: end.bytes }
    if (answer.written !== end.bytes)
      return failure(
        'failed',
        `the destination holds ${answer.written ?? 'an unknown number of'} bytes, ${end.bytes} were sent`,
        { partial: 'left', bytes: end.bytes },
      )
    return { kind: 'written', bytes: end.bytes, size }
  }
  cancelSource()
  abortSink(abortError(end.kind))
  const sinkAnswered = await Promise.race([
    waitSink().then(() => true),
    new Promise<false>((resolve) => {
      const timer = setTimeout(() => resolve(false), TRANSFER_CANCEL_SINK_WAIT_MS)
      timer.unref()
    }),
  ])
  const partial = sinkAnswered ? 'removed' : 'unknown'
  switch (end.kind) {
    case 'cancelled':
      return { kind: 'cancelled', partial, bytes: end.bytes }
    case 'idle':
      return failure('stream-cut', 'no byte moved for too long', {
        partial,
        bytes: end.bytes,
      })
    case 'short':
      return failure('stream-cut', end.detail, { partial, bytes: end.bytes })
    case 'longer':
      return failure('source-changed', 'the file grew while it was copied', {
        partial,
        bytes: end.bytes,
      })
  }
}

/** The sink is a share reached from the hub's own node: a ticket body the node pulls. */
async function pipeToHub(
  env: PipeEnvironment,
  request: PipeRequest,
  source: SourceOffer,
): Promise<PipeResult> {
  const { peerBytes } = env
  if (peerBytes === undefined) return failure('failed', 'this hub has no peer-bytes transport')
  const idleMs = env.idleMs ?? TRANSFER_IDLE_MS
  const state: { pumped: Promise<PipeResult> | null } = { pumped: null }
  let moved = 0
  const counted: PipeRequest = {
    ...request,
    onBytes: (total) => {
      moved = total
      request.onBytes(total)
    },
  }
  let abortSink: (cause: Error) => void = () => undefined
  let cancelSource: () => void = () => undefined
  const handler = (_req: unknown, out: PeerBytesHandlerResponse): void => {
    abortSink = (cause) => {
      if (!out.destroyed) out.destroy(cause)
    }
    state.pumped = (async (): Promise<PipeResult> => {
      const opened = await source.open()
      if ('kind' in opened) {
        out.destroy(abortError('could not open its source'))
        return opened
      }
      cancelSource = opened.cancel
      out.writeHead(200, { 'content-type': 'application/octet-stream' })
      const writer: SinkWriter = {
        write: (chunk) => out.write(chunk),
        onDrain: (listener) => out.once('drain', listener),
        end: () => out.end(),
        abort: abortSink,
      }
      const end = await pump(opened.stream, writer, source.size, counted, idleMs)
      if (end.kind === 'complete') out.end()
      return settle(
        end,
        source.size,
        async () => ({ written: end.bytes, refusal: null }),
        abortSink,
        cancelSource,
      )
    })()
  }
  const offered = await peerBytes.offer({
    label: 'net-tools transfer',
    declaredBytes: source.size,
    handler,
  })
  if (offered.kind !== 'ticket')
    return failure('busy', `offer refused: ${offered.code}`, {
      pressure: true,
    })
  const ticket: PeerBytesTicket = offered.ticket
  const written = writeFromTicket(env, request.sink, ticket, request.mode)
  // A cancel waits for the node to drop its half-made file, but not for ever.
  let hardStop: (() => void) | null = null
  const stopped = new Promise<'stopped'>((resolve) => {
    hardStop = () => {
      const timer = setTimeout(() => resolve('stopped'), TRANSFER_CANCEL_SINK_WAIT_MS)
      timer.unref()
    }
  })
  const onAbort = (): void => {
    abortSink(abortError('cancelled'))
    cancelSource()
    hardStop?.()
  }
  request.signal.addEventListener('abort', onAbort, { once: true })
  try {
    const answer = await Promise.race([written, stopped])
    if (answer === 'stopped') return { kind: 'cancelled', partial: 'unknown', bytes: moved }
    const pumping = state.pumped
    if (pumping === null) {
      // The node refused (or never took the ticket): the source was never opened.
      return answer.kind === 'refused'
        ? failureOfRefusal(answer)
        : failure('failed', 'the destination did not take the ticket')
    }
    const pumpResult = await pumping
    if (pumpResult.kind !== 'written') return pumpResult
    if (answer.kind === 'refused')
      return {
        ...failureOfRefusal(answer),
        bytes: pumpResult.bytes,
        partial: 'unknown',
      }
    return answer.bytes === pumpResult.bytes
      ? pumpResult
      : failure(
          'failed',
          `the destination holds ${answer.bytes} bytes, ${pumpResult.bytes} were sent`,
          { partial: 'left', bytes: pumpResult.bytes },
        )
  } finally {
    request.signal.removeEventListener('abort', onAbort)
  }
}

async function writeFromTicket(
  env: PipeEnvironment,
  place: PipePlace,
  ticket: PeerBytesTicket,
  mode: NetShareWriteMode,
): Promise<NetReachWrittenResult> {
  try {
    return await env.reach.shareWriteFromTicket(
      place.reachNodeId,
      place.route,
      place.path,
      ticket,
      mode,
    )
  } catch (err) {
    return {
      kind: 'refused',
      reason: 'failed',
      detail: err instanceof Error ? err.message : String(err),
    }
  }
}

/** The sink is a share reached from an agent: a node stream the hub writes into. */
async function pipeToNode(
  env: PipeEnvironment,
  request: PipeRequest,
  source: SourceOffer,
): Promise<PipeResult> {
  const { nodeStreams } = env
  if (nodeStreams === undefined) return failure('failed', 'this hub has no node-streams facility')
  const idleMs = env.idleMs ?? TRANSFER_IDLE_MS
  const { sink } = request
  let offered
  try {
    offered = await env.reach.shareOfferUploadStream(
      sink.reachNodeId,
      sink.hostId,
      sink.route,
      sink.path,
      request.mode,
    )
  } catch (err) {
    return failure('node-unreachable', err instanceof Error ? err.message : String(err))
  }
  if (offered.kind === 'refused') return failureOfRefusal(offered)
  const opened = await source.open()
  if ('kind' in opened) {
    // The destination was offered: take it and end it at once so the node drops its half-made file.
    const taken = await nodeStreams.open(offered.offer)
    if (taken.kind === 'session') taken.session.end('error')
    return opened
  }
  const taken = await nodeStreams.open(offered.offer)
  if (taken.kind !== 'session') {
    opened.cancel()
    return openFailure(taken.code, taken.detail)
  }
  const { session } = taken
  const wire = session.stream
  wire.on('error', () => undefined)
  let answerText = ''
  wire.on('data', (chunk: Buffer) => {
    answerText += chunk.toString('utf8')
  })
  const wireDone = new Promise<void>((resolve) => {
    wire.once('end', resolve)
    wire.once('close', resolve)
    wire.once('error', () => resolve())
  })
  const writer: SinkWriter = {
    write: (chunk) => wire.write(chunk),
    onDrain: (listener) => wire.once('drain', listener),
    // Half-close: the node sees EOF, finishes the write and answers one line.
    end: () => wire.end(),
    abort: () => session.end('error'),
  }
  const end = await pump(opened.stream, writer, source.size, request, idleMs)
  if (end.kind === 'complete') writer.end()
  return settle(
    end,
    source.size,
    async () => {
      await Promise.race([
        Promise.all([session.ended, wireDone]),
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, idleMs)
          timer.unref()
        }),
      ])
      const answer = parseUploadAnswer(answerText)
      if (answer.reason === 'written' && answer.bytes !== undefined)
        return { written: answer.bytes, refusal: null }
      const reason = answer.reason === 'written' ? 'failed' : answer.reason
      return {
        written: null,
        refusal: failure(
          isFailureReason(reason) ? reason : 'failed',
          `the destination answered ${reason}`,
          {
            partial: 'unknown',
          },
        ),
      }
    },
    writer.abort,
    opened.cancel,
  )
}

function isFailureReason(value: string): value is NetTransferFailureReason {
  return NetTransferFailureReasonSchema.safeParse(value).success
}
