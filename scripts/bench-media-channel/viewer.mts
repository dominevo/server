/**
 * One viewer of `bench-media-channel.mts`: a data channel to a hub and the protocol on it. It decodes
 * nothing: it puts messages together, counts and confirms as a page does.
 */
import {
  decodeHubMessage,
  encodeMediaText,
  HUB_TO_PAGE_KINDS,
  type HubMessage,
  MEDIA_SUBPROTOCOL,
  type MediaAccept,
  MediaReassembler,
  type PageMessage,
} from '@dominevo/types/media-protocol'
import { RTCPeerConnection } from 'werift'
import { peerInternalsOf } from '../../packages/addon-pipeline/src/stream-broker/media-channel/werift-internals.js'

/** Gives an offer to the hub and answers with the hub's answer. */
export type Offer = (offer: string) => Promise<string>

const OPEN_MAX_MS = 15_000
const ACK_EVERY_MS = 250
const ACK_EVERY_BYTES = 256 * 1024
/** Main profile at the highest level: what a page says it plays when it plays H.264. */
const ACCEPT: MediaAccept = { yes: ['avc1.640034'], no: [] }

type Heard = (message: HubMessage) => boolean

export interface OpenedStream {
  /** From the `open` to the hub's `opened`. */
  readonly openedMs: number
  /** From the `open` to the first whole picture. */
  readonly pictureMs: number
}

export class Viewer {
  bytes = 0
  pictures = 0
  private readonly reader = new MediaReassembler({ accept: HUB_TO_PAGE_KINDS })
  private readonly peer = new RTCPeerConnection({ iceServers: [] })
  private readonly channel = this.peer.createDataChannel(MEDIA_SUBPROTOCOL)
  private readonly waiting = new Set<{ heard: Heard; failed: (err: Error) => void }>()
  private accept = ACCEPT
  private stream = 0
  private onPicture: (() => void) | null = null
  private acked = { at: 0, bytes: 0 }

  /** From nothing to the hub's `welcome`. */
  async connect(offer: Offer): Promise<number> {
    const began = performance.now()
    const internals = peerInternalsOf(this.peer)
    // Calls nobody but the hub.
    if (internals !== null) internals.ice.stunServer = undefined
    this.channel.onMessage.subscribe((data) => this.take(data))
    this.channel.stateChanged.subscribe((state) => {
      if (state === 'closed') this.fail(new Error('the channel closed'))
    })
    await this.peer.setLocalDescription(await this.peer.createOffer())
    const answer = await offer(this.peer.localDescription?.sdp ?? '')
    const welcome = this.until((message) => message.t === 'welcome', 'a welcome')
    const opened = new Promise<void>((done) => {
      this.channel.stateChanged.subscribe((state) => {
        if (state === 'open') done()
      })
    })
    await this.peer.setRemoteDescription({ type: 'answer', sdp: answer })
    await Promise.race([opened, welcome])
    this.say({ t: 'hello', caps: [] })
    await welcome
    return performance.now() - began
  }

  async open(camera: number): Promise<OpenedStream> {
    const stream = (this.stream += 1)
    const began = performance.now()
    let pictureAt: number | null = null
    const picture = new Promise<void>((done) => {
      this.onPicture = () => {
        pictureAt = performance.now()
        this.onPicture = null
        done()
      }
    })
    let asked: string | null = null
    const opened = this.until((message) => {
      if (message.t === 'refused' && message.reason === 'codec-unasked' && message.codec) {
        asked = message.codec
        return true
      }
      if (message.t === 'refused') throw new Error(`camera ${String(camera)}: ${message.reason}`)
      return message.t === 'opened'
    }, 'the stream')
    this.say({
      t: 'open',
      stream,
      camera,
      start: { kind: 'live', intent: 'play' },
      profile: 'high',
      accept: this.accept,
      audio: false,
      talk: false,
    })
    await opened
    if (asked !== null) {
      // As a page does: it answers for this string, and asks again. Only H.264 is taken as it is.
      const string: string = asked
      const plays = string.startsWith('avc1.')
      this.accept = {
        yes: plays ? [...this.accept.yes, string] : this.accept.yes,
        no: plays ? this.accept.no : [...this.accept.no, string],
      }
      return this.open(camera)
    }
    const openedMs = performance.now() - began
    await Promise.race([picture, this.until(() => false, 'a picture')])
    return { openedMs, pictureMs: (pictureAt ?? performance.now()) - began }
  }

  closeStream(): void {
    this.say({ t: 'close', stream: this.stream })
  }

  async leave(): Promise<void> {
    this.waiting.clear()
    this.channel.close()
    await new Promise((done) => setTimeout(done, 100))
    await this.peer.close()
  }

  private say(message: PageMessage): void {
    this.channel.send(encodeMediaText(message))
  }

  private fail(err: Error): void {
    for (const waiter of [...this.waiting]) waiter.failed(err)
  }

  private until(heard: Heard, what: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const over = (): void => {
        clearTimeout(timer)
        this.waiting.delete(waiter)
      }
      const failed = (err: Error): void => {
        over()
        reject(err)
      }
      const waiter = {
        heard: (message: HubMessage): boolean => {
          try {
            if (!heard(message)) return false
          } catch (err: unknown) {
            failed(err instanceof Error ? err : new Error(String(err)))
            return true
          }
          over()
          resolve()
          return true
        },
        failed,
      }
      const timer = setTimeout(() => failed(new Error(`waited too long for ${what}`)), OPEN_MAX_MS)
      this.waiting.add(waiter)
    })
  }

  private take(data: string | Buffer): void {
    if (typeof data === 'string') {
      const read = decodeHubMessage(data)
      if (!read.ok) return
      const message = read.value
      if (message.t === 'bye')
        return this.fail(new Error(`the hub said goodbye: ${message.reason}`))
      for (const waiter of [...this.waiting]) waiter.heard(message)
      return
    }
    this.bytes += data.byteLength
    const taken = this.reader.take(data)
    if (taken.status !== 'complete' || taken.message.header.kind !== 'video-unit') return
    const { stream, seq } = taken.message.header
    if (stream !== this.stream) return
    this.pictures += 1
    this.onPicture?.()
    this.confirm(stream, seq, taken.message.payload.byteLength)
  }

  private confirm(stream: number, seq: number, bytes: number): void {
    const now = performance.now()
    const waiting = this.acked.bytes + bytes
    if (now - this.acked.at < ACK_EVERY_MS && waiting < ACK_EVERY_BYTES) {
      this.acked = { at: this.acked.at, bytes: waiting }
      return
    }
    this.acked = { at: now, bytes: 0 }
    this.say({ t: 'ack', stream, seq, bufferMs: 0 })
  }
}
