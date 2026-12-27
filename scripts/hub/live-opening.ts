/**
 * One live opening over the media socket, timed as a page would see it (planning#1368). It decodes
 * nothing: a picture counts when its last byte is here.
 */
import {
  decodeHubMessage,
  HUB_TO_PAGE_KINDS,
  type HubMessage,
  type MediaAccept,
  MediaReassembler,
  type PageMessage,
} from '@dominevo/types/media-protocol'

/** The part of a socket this needs. */
export interface OpeningSocket {
  send(text: string): void
  close(): void
  onMessage(take: (data: Uint8Array | string) => void): void
  onEnd(told: (why: string) => void): void
}

export interface OpeningAsked {
  readonly camera: number
  readonly profile: 'high' | 'mid' | 'low'
  readonly accept: MediaAccept
  /** Give up when the asked picture is not there by then. */
  readonly maxMs: number
}

export interface OpeningTimes {
  /** From the `open` to the first whole picture, whichever stream it is of. */
  readonly firstMs: number
  /** What that picture was. */
  readonly first: string
  /** To the first picture of the full conversion, or of the stream as it is. `null`: it did not come. */
  readonly fullMs: number | null
  /** `current-gop` or `next-keyframe`, of each attach. */
  readonly attached: readonly string[]
}

export type Opening =
  | { readonly kind: 'open'; readonly times: OpeningTimes; readonly close: () => void }
  /** The hub asks for the device's answer to this string. */
  | { readonly kind: 'ask'; readonly codec: string }
  | { readonly kind: 'refused'; readonly reason: string }

const STREAM = 1
const wordsOf = (served: { codecPath: string; reduced: string | null }): string =>
  served.reduced === null ? served.codecPath : `${served.codecPath} (${served.reduced})`

/** Opens one stream and resolves with its times when the picture that was asked for is there. */
export function timeOpening(
  socket: OpeningSocket,
  asked: OpeningAsked,
  now: () => number = () => performance.now(),
): Promise<Opening> {
  const reader = new MediaReassembler({ accept: HUB_TO_PAGE_KINDS })
  const say = (message: PageMessage): void => socket.send(JSON.stringify(message))
  return new Promise((resolve) => {
    let askedAt = 0
    let served: { readonly codecPath: string; readonly reduced: string | null } | null = null
    let first: Pick<OpeningTimes, 'firstMs' | 'first'> | null = null
    let attached: readonly string[] = []
    let done = false

    const finish = (opening: Opening): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (opening.kind !== 'open') socket.close()
      resolve(opening)
    }
    const giveUp = (reason: string): void => {
      if (first === null) finish({ kind: 'refused', reason })
      else finish(opened(null))
    }
    const opened = (fullMs: number | null): Opening => ({
      kind: 'open',
      times: { firstMs: first?.firstMs ?? 0, first: first?.first ?? '', fullMs, attached },
      close: () => socket.close(),
    })
    const timer = setTimeout(() => giveUp('no picture in time'), asked.maxMs)

    const heard = (message: HubMessage): void => {
      if (message.t === 'welcome') {
        askedAt = now()
        const { camera, profile, accept } = asked
        const start = { kind: 'live', intent: 'play' } as const
        say({
          t: 'open',
          stream: STREAM,
          camera,
          start,
          profile,
          accept,
          audio: false,
          talk: false,
        })
      } else if (message.t === 'opened' || message.t === 'profile') {
        served = { codecPath: message.codecPath, reduced: message.reduced }
      } else if (message.t === 'attach') attached = [...attached, message.source]
      else if (message.t === 'refused') {
        const { reason, codec } = message
        if (reason === 'codec-unasked' && codec !== undefined) finish({ kind: 'ask', codec })
        else finish({ kind: 'refused', reason })
      } else if (message.t === 'ended' || message.t === 'bye') giveUp(message.reason)
    }
    const picture = (seq: number): void => {
      say({ t: 'ack', stream: STREAM, seq, bufferMs: 0 })
      if (served === null || done) return
      const ms = now() - askedAt
      first ??= { firstMs: ms, first: wordsOf(served) }
      // A smaller picture with nothing to come after it is the answer, not the full picture.
      const staysSmall =
        served.reduced === 'conversion-failed' ||
        (served.reduced === null && served.codecPath === 'lower-stream')
      if (staysSmall) finish(opened(null))
      else if (served.reduced === null) finish(opened(ms))
    }

    socket.onEnd((why) => giveUp(`the connection ended: ${why}`))
    socket.onMessage((data) => {
      if (typeof data === 'string') {
        const read = decodeHubMessage(data)
        if (read.ok) heard(read.value)
        return
      }
      const taken = reader.take(data)
      if (taken.status !== 'complete') return
      const { kind, seq } = taken.message.header
      if (kind === 'video-unit') picture(seq)
    })
    say({ t: 'hello', caps: [] })
  })
}

/** Opens until every string the hub asks about has its answer: H.265 is refused, H.264 is taken. */
export async function openWithoutH265(
  dial: () => Promise<OpeningSocket>,
  asked: Omit<OpeningAsked, 'accept'>,
  known: MediaAccept = { yes: [], no: [] },
): Promise<{ readonly opening: Opening; readonly accept: MediaAccept }> {
  let accept = known
  for (let asks = 0; asks < 8; asks += 1) {
    const opening = await timeOpening(await dial(), { ...asked, accept })
    if (opening.kind !== 'ask') return { opening, accept }
    const { codec } = opening
    accept = codec.startsWith('avc1.')
      ? { ...accept, yes: [...accept.yes, codec] }
      : { ...accept, no: [...accept.no, codec] }
  }
  return { opening: { kind: 'refused', reason: 'the hub asked about too many codecs' }, accept }
}
