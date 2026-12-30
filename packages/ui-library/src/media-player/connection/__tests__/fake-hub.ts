/** A hub at the other end of a carrier: it reads what the page says with the published reader. */
import {
  type AudioConfig,
  decodeMediaMessage,
  decodePageMessage,
  encodeAudioConfig,
  encodeMediaPieces,
  encodeMediaText,
  encodeVideoConfig,
  type HubMessage,
  joinNalUnits,
  type MediaHeaderInput,
  type MediaMessage,
  type PageMessage,
} from '@dominevo/types/media-protocol'
import type { CarrierEvents, DialCarrier } from '../carrier'

const SPS = [0x67, 0x64, 0x00, 0x0b, 0xac, 0xb2, 0x02, 0x83, 0x3f]
const PPS = [0x68, 0xeb, 0xc3, 0xcb]

/** One channel at 16 kHz: a frame is 64 ms. */
export const AAC_16K: AudioConfig = {
  codec: 'aac',
  channels: 1,
  sampleRate: 16_000,
  codecString: 'mp4a.40.2',
  specificConfig: Uint8Array.of(0x14, 0x08),
}

export class FakeSocket {
  readonly heard: PageMessage[] = []
  readonly voice: MediaMessage[] = []
  /** Told of each voice frame. */
  onVoice: ((message: MediaMessage, socket: FakeSocket) => void) | null = null
  /** Told of each picture that leaves, for what leaves with it. */
  onPicture: ((stream: number, timeMs: number, run: number) => void) | null = null
  /** What the page sent and the browser still holds. */
  waitingBytes = 0
  closedWith: number | null = null
  private seq = 0
  constructor(
    private readonly events: CarrierEvents,
    private readonly answer: (message: PageMessage, socket: FakeSocket) => void,
  ) {}

  take(data: string | Uint8Array): void {
    if (typeof data !== 'string') {
      const message = decodeMediaMessage(data)
      if (!message.ok) throw new Error(`the hub cannot read this: ${message.reason}`)
      this.voice.push(message.value)
      return this.onVoice?.(message.value, this)
    }
    const read = decodePageMessage(data)
    if (!read.ok) throw new Error(`the hub cannot read this: ${data}`)
    this.heard.push(read.value)
    this.answer(read.value, this)
  }
  said<T extends PageMessage['t']>(t: T): readonly Extract<PageMessage, { t: T }>[] {
    return this.heard.filter((message): message is Extract<PageMessage, { t: T }> => {
      return message.t === t
    })
  }
  say(message: HubMessage): void {
    this.events.message(encodeMediaText(message))
  }
  sayText(text: string): void {
    this.events.message(text)
  }
  sayBytes(bytes: Uint8Array): void {
    this.events.message(bytes)
  }
  media(header: Omit<MediaHeaderInput, 'seq'>, payload: Uint8Array): void {
    this.seq += 1
    for (const piece of encodeMediaPieces({ ...header, seq: this.seq }, payload)) {
      this.events.message(piece)
    }
  }
  config(stream: number, codecString = 'avc1.64000b', epoch = 1, run = 1): void {
    const parameterSets = [Uint8Array.from(SPS), Uint8Array.from(PPS)]
    const config = { codec: 'h264', width: 320, height: 180, codecString, parameterSets } as const
    this.media({ kind: 'video-config', timeMs: 0, epoch, run, stream }, encodeVideoConfig(config))
  }
  picture(
    stream: number,
    timeMs: number,
    flags: MediaHeaderInput['flags'] = {},
    size = 8,
    run = 1,
  ): void {
    const payload = joinNalUnits([new Uint8Array(size).fill(1)])
    this.media({ kind: 'video-unit', timeMs, epoch: 1, run, stream, flags }, payload)
    this.onPicture?.(stream, timeMs, run)
  }
  soundConfig(stream: number, config: AudioConfig = AAC_16K, run = 1, epoch = 1): void {
    const header = { kind: 'audio-config', timeMs: 0, epoch, run, stream } as const
    this.media(header, encodeAudioConfig(config))
  }
  /** One that cannot be read. */
  brokenSoundConfig(stream: number, run = 1): void {
    this.media({ kind: 'audio-config', timeMs: 0, epoch: 1, run, stream }, Uint8Array.of(0))
  }
  sound(stream: number, timeMs: number, run = 1): void {
    this.media({ kind: 'audio-frame', timeMs, epoch: 1, run, stream }, Uint8Array.of(1, 2, 3))
  }
  /** The hub, or the network, ends it. */
  drop(code: number): void {
    this.closedWith = code
    this.events.closed(code)
  }
}

export interface FakeHub {
  readonly sockets: FakeSocket[]
  readonly dial: DialCarrier
  readonly last: () => FakeSocket
}

export function fakeHub(
  answer: (message: PageMessage, socket: FakeSocket) => void = (message, socket) => {
    if (message.t === 'hello') socket.say({ t: 'welcome', limits: { streams: 8 } })
    if (message.t === 'ping') socket.say({ t: 'pong', id: message.id })
  },
): FakeHub {
  const sockets: FakeSocket[] = []
  return {
    sockets,
    last: () => {
      const socket = sockets.at(-1)
      if (socket === undefined) throw new Error('nobody dialled')
      return socket
    },
    dial: (events) => {
      const socket = new FakeSocket(events, answer)
      sockets.push(socket)
      return {
        kind: 'websocket',
        get waitingBytes() {
          return socket.waitingBytes
        },
        // A message is never answered inside the call that sent it.
        send: (data) => void Promise.resolve().then(() => socket.take(data)),
        close: (code) => {
          socket.closedWith = code
        },
      }
    },
  }
}
