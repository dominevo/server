import {
  DeviceType,
  type DeviceContext,
  type IDeviceRuntimeState,
  type IMediaPlayerProvider,
  type IScopedLogger,
  type MediaPlayerStatus,
  MediaPlayerStatusSchema,
  type SystemEvent,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CastConnection, type CastTransport } from '../cast/connection.js'
import { CastFrameDecoder, encodeCastFrame } from '../cast/framing.js'
import {
  DEFAULT_MEDIA_RECEIVER_APP_ID,
  NS_HEARTBEAT,
  NS_MEDIA,
  NS_RECEIVER,
  PLATFORM_RECEIVER_ID,
  type CastReceiverSnapshot,
} from '../cast/messages.js'
import { ChromecastPlayerDevice, RECONNECT_START_MS } from '../devices/chromecast-player-device.js'

const NOW = 1_800_000_000_000
const TWO_HOURS_MS = 2 * 60 * 60 * 1000
const LINK = 'http://hub.example/stream.mp4'
const APP = { appId: DEFAULT_MEDIA_RECEIVER_APP_ID, sessionId: 'sess-1', transportId: 'web-9' }

type MediaPhase = 'PLAYING' | 'PAUSED' | 'IDLE'

interface ReceiverMedia {
  readonly contentId: string
  readonly durationMs: number
  phase: MediaPhase
  idleReason: 'FINISHED' | null
  basePositionMs: number
  since: number
  endTimer: ReturnType<typeof setTimeout> | null
}

/**
 * A receiver that behaves like the stock media receiver: it speaks only on a state change (load,
 * play, pause, seek, end) or in answer to a media GET_STATUS, and every status after the load
 * leaves out the `media` object. Its state outlives a connection, like a real device's.
 */
class RealReceiver {
  app: typeof APP | null = null
  media: ReceiverMedia | null = null
  current: ReceiverTransport | null = null

  connect(): ReceiverTransport {
    this.current = new ReceiverTransport(this)
    return this.current
  }

  positionMs(): number {
    const m = this.media
    if (m === null) return 0
    if (m.phase !== 'PLAYING') return m.basePositionMs
    return Math.min(m.durationMs, m.basePositionMs + (Date.now() - m.since))
  }

  mediaStatus(withMedia: boolean): object {
    const m = this.media
    if (m === null) return { type: 'MEDIA_STATUS', status: [] }
    return {
      type: 'MEDIA_STATUS',
      status: [
        {
          mediaSessionId: 1,
          playerState: m.phase,
          ...(m.idleReason !== null ? { idleReason: m.idleReason } : {}),
          currentTime: this.positionMs() / 1000,
          ...(withMedia
            ? { media: { contentId: m.contentId, duration: m.durationMs / 1000 } }
            : {}),
        },
      ],
    }
  }

  /** The player changed state on its own: tell the connected sender. */
  announce(withMedia: boolean): void {
    this.current?.say(NS_MEDIA, APP.transportId, this.mediaStatus(withMedia))
  }

  armEnd(): void {
    const m = this.media
    if (m === null) return
    if (m.endTimer !== null) clearTimeout(m.endTimer)
    m.endTimer = null
    if (m.phase !== 'PLAYING') return
    m.endTimer = setTimeout(() => {
      m.basePositionMs = m.durationMs
      m.phase = 'IDLE'
      m.idleReason = 'FINISHED'
      this.announce(false)
    }, m.durationMs - this.positionMs())
  }
}

class ReceiverTransport implements CastTransport {
  closed = false
  private mediaSent = false
  private data: ((buf: Buffer) => void) | null = null
  private onClose_: (() => void) | null = null
  private readonly decoder = new CastFrameDecoder()

  constructor(private readonly receiver: RealReceiver) {}

  say(namespace: string, source: string, body: object, requestId?: number): void {
    if (this.closed) return
    this.data?.(
      encodeCastFrame({
        sourceId: source,
        destinationId: 'sender-0',
        namespace,
        payload: JSON.stringify(requestId === undefined ? body : { ...body, requestId }),
      }),
    )
  }

  write(buf: Buffer): void {
    for (const f of this.decoder.push(buf)) {
      const body: Record<string, unknown> = JSON.parse(f.payload)
      const requestId = typeof body['requestId'] === 'number' ? body['requestId'] : undefined
      this.handle(f.namespace, f.destinationId, String(body['type']), body, requestId)
    }
  }

  private handle(
    namespace: string,
    destination: string,
    type: string,
    body: Record<string, unknown>,
    requestId: number | undefined,
  ): void {
    const r = this.receiver
    if (namespace === NS_HEARTBEAT && type === 'PING') {
      this.say(NS_HEARTBEAT, PLATFORM_RECEIVER_ID, { type: 'PONG' })
      return
    }
    if (namespace === NS_RECEIVER) {
      if (type === 'LAUNCH') r.app = APP
      this.say(
        NS_RECEIVER,
        PLATFORM_RECEIVER_ID,
        {
          type: 'RECEIVER_STATUS',
          status: {
            applications: r.app === null ? [] : [r.app],
            volume: { level: 0.4, muted: false },
          },
        },
        requestId,
      )
      return
    }
    if (namespace !== NS_MEDIA || destination !== APP.transportId) return
    const m = r.media
    switch (type) {
      case 'LOAD': {
        const media = body['media']
        const contentId =
          typeof media === 'object' && media !== null && 'contentId' in media
            ? String(media.contentId)
            : ''
        r.media = {
          contentId,
          durationMs: TWO_HOURS_MS,
          phase: 'PLAYING',
          idleReason: null,
          basePositionMs: 0,
          since: Date.now(),
          endTimer: null,
        }
        r.armEnd()
        this.say(NS_MEDIA, APP.transportId, r.mediaStatus(true), requestId)
        this.mediaSent = true
        return
      }
      case 'GET_STATUS': {
        // The first status a sender gets carries the media; the ones after it do not.
        this.say(NS_MEDIA, APP.transportId, r.mediaStatus(!this.mediaSent), requestId)
        this.mediaSent = true
        return
      }
      case 'PAUSE':
      case 'PLAY': {
        if (m === null) return
        m.basePositionMs = r.positionMs()
        m.since = Date.now()
        m.phase = type === 'PAUSE' ? 'PAUSED' : 'PLAYING'
        r.armEnd()
        this.say(NS_MEDIA, APP.transportId, r.mediaStatus(false), requestId)
        return
      }
      default:
        return
    }
  }

  onData(cb: (buf: Buffer) => void): void {
    this.data = cb
  }
  onClose(cb: () => void): void {
    this.onClose_ = cb
  }
  close(): void {
    this.closed = true
  }
  /** The socket dies under the sender. */
  drop(): void {
    this.closed = true
    this.onClose_?.()
  }
}

const logger: IScopedLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: () => logger,
  withTags: () => logger,
}

describe('CastConnection against a receiver that speaks only on a change', () => {
  let receiver: RealReceiver
  let connection: CastConnection
  const seen: CastReceiverSnapshot[] = []

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    receiver = new RealReceiver()
    seen.length = 0
    connection = new CastConnection(receiver.connect(), logger, 7)
    connection.onStatus((s) => seen.push(s))
    connection.connect()
  })
  afterEach(() => {
    connection.close()
    vi.useRealTimers()
  })

  async function startFilm(): Promise<void> {
    await connection.launchDefaultReceiver()
    await connection.load({ mediaId: LINK, contentType: 'video/mp4' })
  }

  it('asks for the media status while it plays, so the position advances', async () => {
    await startFilm()
    await vi.advanceTimersByTimeAsync(20_000)
    const last = seen.at(-1)
    expect(last?.playerState).toBe('PLAYING')
    expect(last?.currentTimeMs).toBeGreaterThanOrEqual(15_000)
    expect(last?.currentTimeMs).toBeLessThanOrEqual(20_000)
  })

  it('keeps the content id and the duration when a later status leaves out the media', async () => {
    await startFilm()
    await vi.advanceTimersByTimeAsync(10_000)
    const last = seen.at(-1)
    expect(last?.contentId).toBe(LINK)
    expect(last?.durationMs).toBe(TWO_HOURS_MS)
  })

  it('stamps the position with the time the receiver reported it, and a volume change keeps it', async () => {
    await startFilm()
    await vi.advanceTimersByTimeAsync(10_000)
    const before = seen.at(-1)
    expect(before?.positionReportedAtMs).toBe(NOW + 10_000)
    const t = receiver.current
    if (t === null) throw new Error('no transport')
    t.say(NS_RECEIVER, PLATFORM_RECEIVER_ID, {
      type: 'RECEIVER_STATUS',
      status: { applications: [APP], volume: { level: 0.9 } },
    })
    const after = seen.at(-1)
    expect(after?.volume).toBe(0.9)
    expect(after?.positionReportedAtMs).toBe(NOW + 10_000)
  })

  it('reports FINISHED at the end of a film the receiver never mentioned in between', async () => {
    await startFilm()
    await vi.advanceTimersByTimeAsync(TWO_HOURS_MS + 1_000)
    const last = seen.at(-1)
    expect(last?.playerState).toBe('IDLE')
    expect(last?.idleReason).toBe('FINISHED')
    expect(last?.contentId).toBe(LINK)
    expect(last?.currentTimeMs).toBe(TWO_HOURS_MS)
  })

  it('does not ask while the player is paused', async () => {
    await startFilm()
    await connection.pause()
    const count = seen.length
    await vi.advanceTimersByTimeAsync(20_000)
    expect(seen.length).toBe(count)
  })
})

describe('ChromecastPlayerDevice across a reconnect to a receiver that kept playing', () => {
  let receiver: RealReceiver
  let device: ChromecastPlayerDevice
  let provider: IMediaPlayerProvider
  const written: MediaPlayerStatus[] = []
  const transports: ReceiverTransport[] = []

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    receiver = new RealReceiver()
    written.length = 0
    transports.length = 0
    let runtime: IDeviceRuntimeState | null = null
    const providers = new Map<string, unknown>()
    // Stub boundary: the real DeviceContext is far wider than the members the device reads.
    const ctx = {
      id: 41,
      stableId: 'cast:abc',
      parentDeviceId: null,
      deviceMeta: {
        type: DeviceType.MediaPlayer,
        name: 'Living room TV',
        location: null,
        disabled: false,
        addonId: 'provider-chromecast',
        metadata: {},
      },
      persistedConfig: { castId: 'abc', host: '192.0.2.10', port: 8009, model: 'Chromecast' },
      initialRuntimeState: {},
      logger,
      eventBus: {
        emit: vi.fn(),
        getRecent: vi.fn(() => []),
        subscribe: vi.fn((_f: unknown, _cb: (e: SystemEvent) => void) => () => undefined),
      },
      persistConfig: vi.fn(async () => undefined),
      bindRuntimeState: (rs: IDeviceRuntimeState) => {
        runtime = rs
      },
      registerNativeCap: vi.fn((cap: { name: string; runtimeState?: unknown }, p: unknown) => {
        providers.set(cap.name, p)
        if (cap.runtimeState && runtime) {
          runtime.installCapSchema(
            cap.name,
            cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
          )
        }
      }),
      devices: {},
      api: {},
    } as unknown as DeviceContext
    device = new ChromecastPlayerDevice(
      ctx,
      async (_host, _port, deviceId, log) => {
        const transport = receiver.connect()
        transports.push(transport)
        return new CastConnection(transport, log, deviceId)
      },
      async () => null,
    )
    const setCapState = device.runtimeState.setCapState.bind(device.runtimeState)
    vi.spyOn(device.runtimeState, 'setCapState').mockImplementation((cap, value) => {
      if (cap === 'media-player') {
        const parsed = MediaPlayerStatusSchema.parse(value)
        written.push(parsed)
      }
      return setCapState(cap, value)
    })
    const p = providers.get('media-player')
    if (p === undefined) throw new Error('no provider')
    // Stub boundary: the registry hands the provider back untyped.
    provider = p as IMediaPlayerProvider
  })
  afterEach(async () => {
    await device.removeDevice()
    vi.useRealTimers()
  })

  it('never reads idle, recovers our content id and still controls the receiver', async () => {
    await device.onActivate()
    await vi.advanceTimersByTimeAsync(0)
    await provider.playMedia?.({
      deviceId: 41,
      mediaId: LINK,
      mediaType: 'video',
      contentType: 'video/mp4',
    })
    await vi.advanceTimersByTimeAsync(10_000)
    const before = written.length
    expect(written.at(-1)?.state).toBe('playing')

    transports[0]?.drop()
    await vi.advanceTimersByTimeAsync(RECONNECT_START_MS + 100)
    await vi.advanceTimersByTimeAsync(1_000)

    const after = written.slice(before)
    expect(after.length).toBeGreaterThan(0)
    expect(after.map((s) => s.state)).not.toContain('idle')
    const now = device.runtimeState.getCapState<MediaPlayerStatus>('media-player')
    expect(now?.state).toBe('playing')
    expect(now?.contentId).toBe(LINK)

    await provider.pause?.({ deviceId: 41 })
    expect(receiver.media?.phase).toBe('PAUSED')
  })
})
