import {
  decodeHubMessage,
  encodeMediaText,
  HUB_TO_PAGE_KINDS,
  type HubMessage,
  type MediaMessage,
  MediaReassembler,
  type PageMessage,
} from '@dominevo/types'

export interface ReceivedMedia extends MediaMessage {
  readonly at: number
}

const ACK_EVERY_MS = 250
const ACK_EVERY_BYTES = 256 * 1024

/**
 * The other end, with the protocol's own reader: it confirms from the message handler, at the first
 * picture after 250 ms or 256 KB (planning#1368).
 */
export class PageModel {
  readonly texts: HubMessage[] = []
  readonly media: ReceivedMedia[] = []
  readonly refusals: string[] = []
  acks = true
  private readonly reader = new MediaReassembler({ accept: HUB_TO_PAGE_KINDS })
  private readonly sinceAck = new Map<number, { readonly at: number; readonly bytes: number }>()

  constructor(
    private readonly now: () => number,
    private readonly answer: (text: string) => void,
  ) {}

  receive(message: string | Uint8Array): void {
    if (typeof message === 'string') {
      const decoded = decodeHubMessage(message)
      if (decoded.ok) this.texts.push(decoded.value)
      else this.refusals.push(decoded.reason)
      return
    }
    const outcome = this.reader.take(message)
    if (outcome.status === 'refused') this.refusals.push(outcome.reason)
    if (outcome.status !== 'complete') return
    const { header, payload } = outcome.message
    this.media.push({ header, payload, at: this.now() })
    if (header.kind === 'video-unit' && this.acks) this.maybeAck(header.stream, header.seq, payload)
  }

  /** What a page would say; the model says it at once. */
  say(message: PageMessage): void {
    this.answer(encodeMediaText(message))
  }

  units(stream: number): readonly ReceivedMedia[] {
    return this.media.filter(
      ({ header }) => header.stream === stream && header.kind === 'video-unit',
    )
  }

  sound(stream: number): readonly ReceivedMedia[] {
    return this.media.filter(
      ({ header }) => header.stream === stream && header.kind.startsWith('audio-'),
    )
  }

  said<T extends HubMessage['t']>(t: T): readonly Extract<HubMessage, { t: T }>[] {
    return this.texts.filter((text): text is Extract<HubMessage, { t: T }> => text.t === t)
  }

  private maybeAck(stream: number, seq: number, payload: Uint8Array): void {
    const last = this.sinceAck.get(stream) ?? { at: -Infinity, bytes: 0 }
    const bytes = last.bytes + payload.byteLength
    if (this.now() - last.at < ACK_EVERY_MS && bytes < ACK_EVERY_BYTES) {
      this.sinceAck.set(stream, { at: last.at, bytes })
      return
    }
    this.sinceAck.set(stream, { at: this.now(), bytes: 0 })
    this.say({ t: 'ack', stream, seq, bufferMs: 0 })
  }
}
