import { createServer, type IncomingMessage, request } from 'node:http'
import {
  type AddonDataPlaneServeOptions,
  CALLER_CREDENTIAL_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  CALLER_USERNAME_HEADER,
  CONNECTION_ID_HEADER,
  CONNECTION_PLACE_HEADER,
  encodeMediaReach,
  type LiveProtocolDefault,
  MEDIA_REACH_HEADER,
  MEDIA_SUBPROTOCOL,
  type MediaReach,
} from '@dominevo/types'
import { vi } from 'vitest'
import { WebSocket } from 'ws'
import { specLogger } from '../../../__tests__/fixtures/gop-stream.js'
import { FakeSounds } from '../../../camera-sound/__tests__/fixtures/fake-sounds.js'
import type { ViewerCounts } from '../../../live-viewers.js'
import {
  ChannelCaller,
  type ChannelOptions,
  realWerift,
} from '../../../media-channel/__tests__/fixtures/channel-client.js'
import { ownAddresses } from '../../../media-channel/own-addresses.js'
import { FakeClock } from '../../../media-session/__tests__/fixtures/fake-clock.js'
import { PageModel } from '../../../media-session/__tests__/fixtures/page-model.js'
import {
  type LineOf,
  linesOf,
  openLive,
} from '../../../media-session/__tests__/fixtures/session-rig.js'
import {
  type CameraShape,
  LOW,
  SyntheticCamera,
} from '../../../media-session/__tests__/fixtures/synthetic-camera.js'
import { TrackedFrameBus } from '../../../media-session/__tests__/fixtures/tracked-frame-bus.js'
import type { MediaCarrierKind } from '../../../media-session/index.js'
import type { TalkForStreams } from '../../../talk/talk-desk.js'
import { WEBRTC_FALLBACK_PROFILE } from '../../../webrtc/webrtc-fallback-profile.js'
import { MEDIA_SOCKET_DEFAULTS, type MediaSocketSettings } from '../../limits.js'
import type { MediaLiveSources } from '../../live-sources.js'
import {
  type MediaClips,
  type MediaRecordings,
  type MediaSocketServed,
  serveMediaSocket,
} from '../../serve-media-socket.js'
import { FakeConversions } from './fake-sources.js'

export const reachOf = (...ids: readonly number[]): MediaReach => ({
  live: new Set(ids),
  recordings: new Set(ids),
  clips: new Set(ids),
  talk: new Set(ids),
})

export interface DialOptions {
  readonly user?: string
  /** Which login of theirs, as the hub writes it. */
  readonly login?: string
  readonly reach?: MediaReach
  /** Overrides, or with `undefined` leaves out, what the hub writes. */
  readonly headers?: Readonly<Record<string, string | undefined>>
  readonly protocols?: readonly string[]
  readonly hello?: boolean
  /** Of a socket: what the address carries behind its `?`. */
  readonly query?: string
  /** Of a data channel: how the client makes it, and what it sends in place of its offer. */
  readonly channel?: ChannelOptions
  readonly offer?: string
  /** The hub hangs up while the offer has no answer yet. */
  readonly signal?: AbortSignal
}

export interface Refused {
  readonly status: number
  readonly body: string
}

export interface Posted extends Refused {
  readonly connectionId: string
  /** `null` when it was refused. */
  readonly answer: string | null
  readonly line: ChannelClient['line']
}

/** The goodbye and the code. A data channel has no code: `null`, and the reason is the `bye`. */
export interface Closed {
  readonly code: number | null
  readonly reason: string
}

/** One client on a real connection, with the protocol's own reader. */
export abstract class MediaClient {
  readonly page: PageModel
  closed: Closed | null = null

  constructor(readonly connectionId: string) {
    this.page = new PageModel(
      () => performance.now(),
      (text) => this.send(text),
    )
  }

  abstract send(data: string | Buffer): void
  /** What it sent is out of its hands. */
  abstract drained(): Promise<void>
  /** Closes as a page does. */
  abstract leave(): void
  /** Stays there and takes nothing. */
  abstract stopReading(): void

  open(stream: number, camera: number): void {
    this.page.say(openLive(stream, camera))
  }
}

export class SocketClient extends MediaClient {
  constructor(
    readonly ws: WebSocket,
    connectionId: string,
  ) {
    super(connectionId)
    ws.on('message', (data: Buffer, binary: boolean) => {
      this.page.receive(binary ? data : data.toString('utf8'))
    })
    ws.on('close', (code, reason) => {
      this.closed = { code, reason: reason.toString() }
    })
    ws.on('error', () => {})
  }

  send(data: string | Buffer): void {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(data)
  }

  async drained(): Promise<void> {}

  leave(): void {
    this.ws.close()
  }

  stopReading(): void {
    this.ws.pause()
  }
}

export class ChannelClient extends MediaClient {
  constructor(
    readonly caller: ChannelCaller,
    /** The hub's own request, which stays open as long as the connection. */
    readonly line: { ended: boolean; hangUp(): void },
    connectionId: string,
  ) {
    super(connectionId)
    caller.channel.onMessage.subscribe((data) => this.page.receive(data))
    caller.channel.stateChanged.subscribe((state) => {
      if (state === 'closed') {
        this.closed ??= { code: null, reason: this.page.said('bye')[0]?.reason ?? '' }
      }
    })
  }

  send(data: string | Buffer): void {
    if (this.caller.channel.readyState === 'open') this.caller.channel.send(data)
  }

  async drained(): Promise<void> {
    await until(() => this.caller.channel.bufferedAmount <= 0, 'the messages to leave')
  }

  leave(): void {
    this.caller.leave()
  }

  stopReading(): void {
    this.caller.stopReading()
  }
}

const realTimeout = setTimeout

/** Waits on real sockets. A time that the spec faked moves along, as fast as the real one. */
async function until(done: () => boolean, what: string): Promise<void> {
  for (const end = Date.now() + 10_000; Date.now() < end; ) {
    if (done()) return
    if (vi.isFakeTimers()) {
      await new Promise((next) => realTimeout(next, 5))
      await vi.advanceTimersByTimeAsync(5)
    } else await new Promise((next) => setImmediate(next))
  }
  throw new Error(`waited too long for ${what}`)
}

/**
 * The plane behind a real listener on the loopback, as the addon's own listener runs it. The headers
 * the hub writes are written here; how it comes to them is proved in the hub's own specs.
 */
export class SocketRig {
  readonly logger = specLogger()
  readonly cameras: SyntheticCamera[] = []
  readonly attributions: unknown[] = []
  readonly sources: MediaLiveSources
  readonly sounds = new FakeSounds()
  /** The bus the plane hears tracked frames on. */
  readonly tracked = new TrackedFrameBus()
  settings: MediaSocketSettings = MEDIA_SOCKET_DEFAULTS
  word: LiveProtocolDefault = 'hub'
  counts: (() => ViewerCounts) | null = null
  addresses: () => readonly string[] = ownAddresses
  werift = realWerift
  shape: CameraShape = LOW
  /** What every stream of the camera was measured to take. */
  rungKbps: number | null = null
  plane: AddonDataPlaneServeOptions | null = null
  served: MediaSocketServed | null = null
  private readonly cameraClock = new FakeClock()
  private readonly server = createServer()
  private readonly clients: MediaClient[] = []
  private ticker: ReturnType<typeof setInterval> | null = null
  private dials = 0

  constructor(
    readonly carrier: MediaCarrierKind = 'web-socket',
    readonly recordings?: MediaRecordings,
    readonly talk?: TalkForStreams,
    readonly clips?: MediaClips,
  ) {
    this.sources = {
      slots: vi.fn<MediaLiveSources['slots']>(async (deviceId) => [
        {
          deviceId,
          profile: 'low',
          sourceCamStreamId: 'low',
          brokerId: `${deviceId}/low`,
          status: 'streaming',
        },
      ]),
      admit: vi.fn<MediaLiveSources['admit']>(async () => ({ admit: true })),
      broker: vi.fn<MediaLiveSources['broker']>(async () => ({
        getStats: () => ({ codec: 'h264' }),
        onSdpParameterSets: () => () => {},
        attachFromCurrentGop: (handlers, attribution) => {
          const camera = new SyntheticCamera(this.cameraClock, this.shape, 5)
          // Its codec is read first, by an attach nobody watches.
          if (attribution.kind === 'warmup') return camera.attach(handlers)
          this.attributions.push(attribution)
          this.cameras.push(camera)
          return camera.attach(handlers)
        },
      })),
      releaseUnused: vi.fn<MediaLiveSources['releaseUnused']>(async () => {}),
      viewProfile: () => WEBRTC_FALLBACK_PROFILE,
      rungKbps: () => this.rungKbps,
      conversions: new FakeConversions(),
      sounds: this.sounds,
    }
  }

  async start(): Promise<this> {
    this.served = await serveMediaSocket({
      logger: this.logger,
      dataPlane: {
        serve: async (options) => {
          this.plane = options
          return { baseUrl: '', prefix: options.prefix, dispose: async () => {} }
        },
      },
      manager: {
        mediaLiveSources: () => this.sources,
        setSessionViewerCounts: (_plane, counts) => {
          this.counts = counts
        },
      },
      settings: () => this.settings,
      liveProtocolDefault: () => this.word,
      eventBus: this.tracked.bus,
      ...(this.recordings === undefined ? {} : { recordings: this.recordings }),
      ...(this.clips === undefined ? {} : { clips: this.clips }),
      ...(this.talk === undefined ? {} : { talk: this.talk }),
      channel: { werift: () => this.werift(), addresses: () => this.addresses() },
    })
    this.server.on('request', (req, res) => {
      if (req.method === 'POST') void this.plane?.mediaReach?.offer?.(req, res)
      else void this.plane?.handler(req, res)
    })
    this.server.on('upgrade', (req: IncomingMessage, socket, head) => {
      void this.plane?.upgrade?.(req, socket, head)
    })
    await new Promise<void>((done) => this.server.listen(0, '127.0.0.1', done))
    this.ticker = setInterval(() => this.cameraClock.advance(20), 20)
    return this
  }

  private get port(): number {
    const address = this.server.address()
    if (address === null || typeof address === 'string') throw new Error('not listening')
    return address.port
  }

  /** What the hub writes on the request, for either way in. */
  private stamp(options: DialOptions, connectionId: string): Readonly<Record<string, string>> {
    const user = options.user ?? 'ann'
    const written: Readonly<Record<string, string | undefined>> = {
      [CALLER_USER_ID_HEADER]: user,
      [CALLER_USERNAME_HEADER]: user,
      [CALLER_CREDENTIAL_HEADER]: options.login ?? `login-of-${user}`,
      [CALLER_IS_ADMIN_HEADER]: '0',
      [CONNECTION_ID_HEADER]: connectionId,
      [CONNECTION_PLACE_HEADER]: 'app',
      [MEDIA_REACH_HEADER]: encodeMediaReach(options.reach ?? reachOf(101, 102)) ?? '',
      ...options.headers,
    }
    return Object.fromEntries(
      Object.entries(written).filter((entry): entry is [string, string] => entry[1] !== undefined),
    )
  }

  private socket(options: DialOptions, connectionId: string): WebSocket {
    const protocols = [...(options.protocols ?? [MEDIA_SUBPROTOCOL])]
    const headers = this.stamp(options, connectionId)
    const query = options.query === undefined ? '' : `?${options.query}`
    return new WebSocket(`ws://127.0.0.1:${this.port}/${query}`, protocols, { headers })
  }

  async dial(options: DialOptions = {}): Promise<MediaClient> {
    const client =
      this.carrier === 'web-socket'
        ? await this.dialSocket(options)
        : await this.dialChannel(options)
    if (options.hello !== false) client.page.say({ t: 'hello', caps: [] })
    return client
  }

  async dialSocket(options: DialOptions = {}): Promise<SocketClient> {
    const connectionId = `c-${(this.dials += 1)}`
    const client = new SocketClient(this.socket(options, connectionId), connectionId)
    this.clients.push(client)
    await new Promise<void>((done, failed) => {
      client.ws.once('open', () => done())
      client.ws.once('error', failed)
    })
    return client
  }

  async dialChannel(options: DialOptions = {}): Promise<ChannelClient> {
    const caller = new ChannelCaller(options.channel)
    const offered = await this.post(options, await caller.offer())
    if (offered.answer === null) {
      await caller.close()
      throw new Error(`refused: ${String(offered.status)} ${offered.body}`)
    }
    const client = new ChannelClient(caller, offered.line, offered.connectionId)
    this.clients.push(client)
    await caller.take(offered.answer)
    await until(
      () => caller.channel.readyState !== 'connecting' || offered.line.ended,
      'the channel',
    )
    return client
  }

  /** A plain request, as a page asks whether the plane is offered. */
  async asked(query = ''): Promise<Refused> {
    const res = await fetch(`http://127.0.0.1:${this.port}/${query}`)
    return { status: res.status, body: await res.text() }
  }

  /** The hub's request with a client's offer. Answers when the plane has. */
  async post(options: DialOptions, offer: string): Promise<Posted> {
    const connectionId = `c-${(this.dials += 1)}`
    const headers = this.stamp(options, connectionId)
    return new Promise((done, failed) => {
      const line = { ended: false, hangUp: () => void req.destroy() }
      const { signal } = options
      const asked = { port: this.port, method: 'POST', headers, signal }
      const req = request(asked, (res) => {
        const status = res.statusCode ?? 0
        let body = ''
        const settle = (): void => {
          const answer: unknown = status === 200 ? JSON.parse(body) : null
          const sdp = typeof answer === 'object' && answer !== null && 'answer' in answer
          done({ connectionId, status, body, line, answer: sdp ? String(answer.answer) : null })
        }
        res.on('data', (chunk: Buffer) => {
          body += chunk.toString()
          if (status === 200 && body.endsWith('\n')) settle()
        })
        res.on('error', () => {})
        res.on('close', () => {
          line.ended = true
          if (status !== 200) settle()
        })
      })
      req.on('error', failed)
      req.end(offer)
    })
  }

  /** A dial that is refused before there is a connection. */
  async refused(options: DialOptions = {}): Promise<Refused> {
    if (this.carrier === 'data-channel') {
      const caller = new ChannelCaller(options.channel)
      const posted = await this.post(options, options.offer ?? (await caller.offer()))
      await caller.close()
      if (posted.answer !== null) throw new Error('it was let in')
      return { status: posted.status, body: posted.body }
    }
    const ws = this.socket(options, `c-${(this.dials += 1)}`)
    return new Promise((done, failed) => {
      ws.once('open', () => failed(new Error('it was let in')))
      ws.on('error', () => {})
      ws.once('unexpected-response', (_req, res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () =>
          done({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString() }),
        )
      })
    })
  }

  watching(camera: number): number {
    return this.counts?.().get(camera) ?? 0
  }

  lines(message: string): readonly LineOf[] {
    return linesOf(this.logger, message)
  }

  async stop(): Promise<void> {
    if (this.ticker !== null) clearInterval(this.ticker)
    for (const client of this.clients) {
      if (client instanceof SocketClient) client.ws.terminate()
      else if (client instanceof ChannelClient) void client.caller.close()
    }
    await this.served?.dispose()
    this.server.closeAllConnections()
    await new Promise<void>((done) => this.server.close(() => done()))
  }
}

/** Moves faked time, and lets the real sockets work in between. */
export async function pass(ms: number, stepMs = 250): Promise<void> {
  for (let left = ms; left > 0; left -= stepMs) {
    await vi.advanceTimersByTimeAsync(Math.min(stepMs, left))
    for (let turn = 0; turn < 4; turn += 1) await new Promise((done) => setImmediate(done))
  }
}

/** Fakes the timers of the hub and leaves the sockets alone. */
export const fakeTime = (): void => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'],
  })
}
