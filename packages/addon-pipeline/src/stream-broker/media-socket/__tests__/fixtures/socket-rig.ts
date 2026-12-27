import { createServer, type IncomingMessage } from 'node:http'
import {
  type AddonDataPlaneServeOptions,
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  CALLER_USERNAME_HEADER,
  CONNECTION_ID_HEADER,
  encodeMediaReach,
  MEDIA_REACH_HEADER,
  MEDIA_SUBPROTOCOL,
  type MediaReach,
} from '@dominevo/types'
import { vi } from 'vitest'
import { WebSocket } from 'ws'
import { specLogger } from '../../../__tests__/fixtures/gop-stream.js'
import type { ViewerCounts } from '../../../live-viewers.js'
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
import { WEBRTC_FALLBACK_PROFILE } from '../../../webrtc/webrtc-fallback-profile.js'
import { MEDIA_SOCKET_DEFAULTS, type MediaSocketSettings } from '../../limits.js'
import type { MediaLiveSources } from '../../live-sources.js'
import { type MediaSocketServed, serveMediaSocket } from '../../serve-media-socket.js'
import { FakeConversions } from './fake-sources.js'

export const reachOf = (...ids: readonly number[]): MediaReach => ({
  live: new Set(ids),
  recordings: new Set(ids),
  clips: new Set(ids),
})

export interface DialOptions {
  readonly user?: string
  readonly reach?: MediaReach
  /** Overrides, or with `undefined` leaves out, what the hub writes. */
  readonly headers?: Readonly<Record<string, string | undefined>>
  readonly protocols?: readonly string[]
  readonly hello?: boolean
}

export interface Refused {
  readonly status: number
  readonly body: string
}

/** One client on a real socket, with the protocol's own reader. */
export class SocketClient {
  readonly page: PageModel
  closed: { readonly code: number; readonly reason: string } | null = null

  constructor(
    readonly ws: WebSocket,
    readonly connectionId: string,
  ) {
    this.page = new PageModel(
      () => performance.now(),
      (text) => {
        if (ws.readyState === ws.OPEN) ws.send(text)
      },
    )
    ws.on('message', (data: Buffer, binary: boolean) => {
      this.page.receive(binary ? data : data.toString('utf8'))
    })
    ws.on('close', (code, reason) => {
      this.closed = { code, reason: reason.toString() }
    })
    ws.on('error', () => {})
  }

  open(stream: number, camera: number): void {
    this.page.say(openLive(stream, camera))
  }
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
  settings: MediaSocketSettings = { ...MEDIA_SOCKET_DEFAULTS, enabled: true }
  counts: (() => ViewerCounts) | null = null
  shape: CameraShape = LOW
  plane: AddonDataPlaneServeOptions | null = null
  served: MediaSocketServed | null = null
  private readonly cameraClock = new FakeClock()
  private readonly server = createServer()
  private readonly clients: SocketClient[] = []
  private ticker: ReturnType<typeof setInterval> | null = null
  private dials = 0

  constructor() {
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
      conversions: new FakeConversions(),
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

  private socket(options: DialOptions, connectionId: string): WebSocket {
    const user = options.user ?? 'ann'
    const written: Readonly<Record<string, string | undefined>> = {
      [CALLER_USER_ID_HEADER]: user,
      [CALLER_USERNAME_HEADER]: user,
      [CALLER_IS_ADMIN_HEADER]: '0',
      [CONNECTION_ID_HEADER]: connectionId,
      [MEDIA_REACH_HEADER]: encodeMediaReach(options.reach ?? reachOf(101, 102)) ?? '',
      ...options.headers,
    }
    const headers = Object.fromEntries(
      Object.entries(written).filter((entry): entry is [string, string] => entry[1] !== undefined),
    )
    const protocols = [...(options.protocols ?? [MEDIA_SUBPROTOCOL])]
    return new WebSocket(`ws://127.0.0.1:${this.port}/`, protocols, { headers })
  }

  async dial(options: DialOptions = {}): Promise<SocketClient> {
    const connectionId = `c-${(this.dials += 1)}`
    const client = new SocketClient(this.socket(options, connectionId), connectionId)
    this.clients.push(client)
    await new Promise<void>((done, failed) => {
      client.ws.once('open', () => done())
      client.ws.once('error', failed)
    })
    if (options.hello !== false) client.page.say({ t: 'hello', caps: [] })
    return client
  }

  /** A dial that is refused before the handshake. */
  refused(options: DialOptions = {}): Promise<Refused> {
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
    for (const { ws } of this.clients) ws.terminate()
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
