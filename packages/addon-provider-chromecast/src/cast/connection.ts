import tls from 'node:tls'
import type { IScopedLogger } from '@dominevo/types'
import { CastFrameDecoder, encodeCastFrame } from './framing.js'
import {
  type CastApplication,
  type CastAppSession,
  type CastInbound,
  CastInboundSchema,
  type CastLoadRequest,
  CastPlayerStateSchema,
  type CastReceiverSnapshot,
  DEFAULT_MEDIA_RECEIVER_APP_ID,
  isIdleScreenApp,
  type MediaStatusEntry,
  NS_CONNECTION,
  NS_HEARTBEAT,
  NS_MEDIA,
  NS_RECEIVER,
  PLATFORM_RECEIVER_ID,
  SENDER_ID,
  UnrecognisedReplySchema,
} from './messages.js'

export const HEARTBEAT_INTERVAL_MS = 5_000
export const HEARTBEAT_TIMEOUT_MS = 15_000
export const REQUEST_TIMEOUT_MS = 15_000
/**
 * While a media session plays, the receiver is asked for its status this often: a stock receiver
 * speaks only on a state change, so without the ask a position would stand where the last play,
 * pause or seek left it.
 */
export const MEDIA_POLL_INTERVAL_MS = 5_000
const CONNECT_TIMEOUT_MS = 10_000

/** A byte pipe to one receiver. The connection owns the protocol; the transport owns the socket. */
export interface CastTransport {
  write(buf: Buffer): void
  onData(cb: (buf: Buffer) => void): void
  onClose(cb: () => void): void
  close(): void
}

/**
 * Open a TLS socket to a receiver. The certificate is NOT verified against a CA:
 * a receiver presents a certificate signed by the device itself, so there is no
 * chain a trust store could vouch for. This is a documented trust boundary scoped
 * to this socket — nothing else in the process relaxes verification — and the
 * peer is only ever addressed by the LAN address the operator adopted.
 */
export function openTlsTransport(host: string, port: number): Promise<CastTransport> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, rejectUnauthorized: false })
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error(`connect to ${host}:${port} timed out`))
    }, CONNECT_TIMEOUT_MS)
    let dataCb: ((buf: Buffer) => void) | null = null
    let closeCb: (() => void) | null = null
    socket.on('data', (buf) => dataCb?.(buf))
    socket.once('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    socket.once('close', () => {
      clearTimeout(timer)
      closeCb?.()
    })
    socket.once('secureConnect', () => {
      clearTimeout(timer)
      // After the handshake an error is a close; the `close` event follows.
      socket.on('error', () => undefined)
      resolve({
        write: (buf) => {
          socket.write(buf)
        },
        onData: (cb) => {
          dataCb = cb
        },
        onClose: (cb) => {
          closeCb = cb
        },
        close: () => {
          socket.destroy()
        },
      })
    })
  })
}

interface PendingRequest {
  readonly type: string
  readonly accepts: (msg: CastInbound) => boolean
  readonly resolve: (msg: CastInbound) => void
  readonly reject: (err: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
}

interface ReceiverState {
  appId: string | null
  sessionId: string | null
  volume: number | null
  muted: boolean | null
}

interface MediaState {
  readonly mediaSessionId: number
  readonly entry: MediaStatusEntry
  /** Ms epoch of the status that carried `entry.currentTime`; `null` when it carried none. */
  readonly positionReportedAt: number | null
}

/** One sender connection to one receiver: heartbeat, launch, load and control. */
export class CastConnection {
  private readonly decoder = new CastFrameDecoder()
  private readonly pending = new Map<number, PendingRequest>()
  private readonly statusListeners: Array<(s: CastReceiverSnapshot) => void> = []
  private readonly goneListeners: Array<() => void> = []
  private nextRequestId = 1
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private mediaPoll: ReturnType<typeof setInterval> | null = null
  /** True between finding a running app we did not launch and the media status that answers for it. */
  private mediaPending = false
  /** A launch of ours is in flight: its reply is the launch's to take, not an app to adopt. */
  private launching = false
  private lastHeardAt = 0
  private finished = false
  private session: CastAppSession | null = null
  private lastShownAppId: string | undefined = undefined
  private receiver: ReceiverState = { appId: null, sessionId: null, volume: null, muted: null }
  private media: MediaState | null = null

  constructor(
    private readonly transport: CastTransport,
    private readonly logger: IScopedLogger,
    private readonly deviceId: number,
  ) {
    transport.onData((buf) => this.onBytes(buf))
    transport.onClose(() => this.finish('socket closed'))
  }

  /** Open the virtual connection to the platform receiver and start the heartbeat. */
  connect(): void {
    this.lastHeardAt = Date.now()
    this.send(NS_CONNECTION, PLATFORM_RECEIVER_ID, { type: 'CONNECT' })
    this.heartbeat = setInterval(() => this.beat(), HEARTBEAT_INTERVAL_MS)
    this.mediaPoll = setInterval(() => this.pollMedia(), MEDIA_POLL_INTERVAL_MS)
    // Ask for the receiver's state. A reply that shows the stock media app running adopts it
    // (`adoptRunningApp`), so a reconnect finds what is playing now instead of a blank.
    this.send(NS_RECEIVER, PLATFORM_RECEIVER_ID, {
      type: 'GET_STATUS',
      requestId: this.nextRequestId++,
    })
  }

  onStatus(cb: (s: CastReceiverSnapshot) => void): void {
    this.statusListeners.push(cb)
  }

  /** Fires once when the receiver stops answering or the socket closes; not on `close()`. */
  onGone(cb: () => void): void {
    this.goneListeners.push(cb)
  }

  /** Launch the stock media receiver and resolve once a status lists it. */
  async launchDefaultReceiver(): Promise<CastAppSession> {
    this.launching = true
    let reply: CastInbound
    try {
      reply = await this.request(
        NS_RECEIVER,
        PLATFORM_RECEIVER_ID,
        { type: 'LAUNCH', appId: DEFAULT_MEDIA_RECEIVER_APP_ID },
        (msg) =>
          msg.type === 'RECEIVER_STATUS' &&
          (msg.status.applications ?? []).some((a) => a.appId === DEFAULT_MEDIA_RECEIVER_APP_ID),
      )
    } finally {
      this.launching = false
    }
    if (reply.type !== 'RECEIVER_STATUS') throw new Error('unexpected launch reply')
    const app = (reply.status.applications ?? []).find(
      (a) => a.appId === DEFAULT_MEDIA_RECEIVER_APP_ID,
    )
    if (!app) throw new Error('launch reply carried no app')
    this.session = { appId: app.appId, sessionId: app.sessionId, transportId: app.transportId }
    this.send(NS_CONNECTION, app.transportId, { type: 'CONNECT' })
    return this.session
  }

  async load(req: CastLoadRequest): Promise<void> {
    const session = this.requireSession()
    const tracks = (req.subtitles ?? []).map((s, i) => ({
      trackId: i + 1,
      type: 'TEXT',
      subtype: 'SUBTITLES',
      trackContentId: s.url,
      trackContentType: 'text/vtt',
      name: s.label,
      ...(s.language !== null ? { language: s.language } : {}),
    }))
    const active = req.activeSubtitleIndex ?? null
    await this.request(NS_MEDIA, session.transportId, {
      type: 'LOAD',
      sessionId: session.sessionId,
      autoplay: true,
      currentTime: (req.startPositionMs ?? 0) / 1000,
      activeTrackIds: active !== null && active < tracks.length ? [active + 1] : [],
      media: {
        contentId: req.mediaId,
        contentType: req.contentType,
        streamType: 'BUFFERED',
        ...(req.title !== undefined || req.imageUrl !== undefined
          ? {
              metadata: {
                metadataType: 0,
                ...(req.title !== undefined ? { title: req.title } : {}),
                ...(req.imageUrl !== undefined ? { images: [{ url: req.imageUrl }] } : {}),
              },
            }
          : {}),
        tracks,
      },
    })
  }

  async play(): Promise<void> {
    await this.mediaCommand({ type: 'PLAY' })
  }

  async pause(): Promise<void> {
    await this.mediaCommand({ type: 'PAUSE' })
  }

  async seek(positionMs: number): Promise<void> {
    await this.mediaCommand({ type: 'SEEK', currentTime: positionMs / 1000 })
  }

  async stop(): Promise<void> {
    await this.mediaCommand({ type: 'STOP' })
  }

  async setActiveTracks(trackIds: readonly number[]): Promise<void> {
    await this.mediaCommand({ type: 'EDIT_TRACKS_INFO', activeTrackIds: [...trackIds] })
  }

  /** Set the receiver's volume; `level` is 0..1. */
  async setVolume(level: number): Promise<void> {
    await this.request(NS_RECEIVER, PLATFORM_RECEIVER_ID, {
      type: 'SET_VOLUME',
      volume: { level },
    })
  }

  async setMuted(muted: boolean): Promise<void> {
    await this.request(NS_RECEIVER, PLATFORM_RECEIVER_ID, {
      type: 'SET_VOLUME',
      volume: { muted },
    })
  }

  /** Close the socket. Does not emit `gone`: the caller asked for it. */
  close(): void {
    this.finish(null)
  }

  private requireSession(): CastAppSession {
    if (!this.session) throw new Error('no receiver app is running')
    return this.session
  }

  private mediaCommand(
    body: { readonly type: string } & Record<string, unknown>,
  ): Promise<unknown> {
    const session = this.requireSession()
    if (!this.media) throw new Error('no media session to control')
    return this.request(NS_MEDIA, session.transportId, {
      ...body,
      mediaSessionId: this.media.mediaSessionId,
    })
  }

  private send(namespace: string, destinationId: string, body: object): void {
    if (this.finished) return
    this.transport.write(
      encodeCastFrame({
        sourceId: SENDER_ID,
        destinationId,
        namespace,
        payload: JSON.stringify(body),
      }),
    )
  }

  private request(
    namespace: string,
    destinationId: string,
    body: { readonly type: string } & Record<string, unknown>,
    accepts: (msg: CastInbound) => boolean = () => true,
  ): Promise<CastInbound> {
    if (this.finished) return Promise.reject(new Error('connection closed'))
    const requestId = this.nextRequestId++
    return new Promise<CastInbound>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId)
        reject(new Error(`${body.type} timed out`))
      }, REQUEST_TIMEOUT_MS)
      this.pending.set(requestId, { type: body.type, accepts, resolve, reject, timer })
      this.send(namespace, destinationId, { ...body, requestId })
    })
  }

  private onBytes(buf: Buffer): void {
    try {
      for (const frame of this.decoder.push(buf)) {
        this.lastHeardAt = Date.now()
        if (frame.payloadType === 'binary') {
          this.logger.debug('cast binary frame skipped', {
            tags: { deviceId: this.deviceId },
            meta: { namespace: frame.namespace },
          })
          continue
        }
        this.onPayload(frame.sourceId, frame.namespace, frame.payload)
      }
    } catch (err) {
      this.logger.warn('cast stream corrupt, closing', {
        tags: { deviceId: this.deviceId },
        meta: { err: err instanceof Error ? err.message : String(err) },
      })
      this.finish('corrupt stream')
    }
  }

  private onPayload(sourceId: string, namespace: string, payload: string): void {
    let raw: unknown
    try {
      raw = JSON.parse(payload)
    } catch {
      this.logger.warn('cast payload is not JSON', {
        tags: { deviceId: this.deviceId },
        meta: { namespace },
      })
      return
    }
    const parsed = CastInboundSchema.safeParse(raw)
    if (!parsed.success) {
      this.onUnrecognised(raw, namespace)
      return
    }
    const msg = parsed.data
    switch (msg.type) {
      case 'PING':
        this.send(NS_HEARTBEAT, PLATFORM_RECEIVER_ID, { type: 'PONG' })
        return
      case 'PONG':
        return
      case 'CLOSE':
        this.onClosed(sourceId)
        return
      case 'RECEIVER_STATUS':
        this.applyReceiverStatus(msg)
        this.settle(msg.requestId, msg)
        this.emitSnapshot()
        return
      case 'MEDIA_STATUS':
        this.media = this.nextMedia(msg.status[0])
        this.mediaPending = false
        this.settle(msg.requestId, msg)
        this.emitSnapshot()
        return
      case 'INVALID_REQUEST':
      case 'LOAD_FAILED':
      case 'LOAD_CANCELLED':
      case 'LAUNCH_ERROR':
      case 'INVALID_PLAYER_STATE':
        this.failRequest(msg.requestId, msg.type, msg.reason)
        return
    }
  }

  /**
   * The media state after a status. A later status of the same media session may leave out the
   * `media` object: what is already known about it (content id, duration) is kept. A different
   * session, or no session at all, replaces it.
   */
  private nextMedia(entry: MediaStatusEntry | undefined): MediaState | null {
    if (entry === undefined) return null
    const known =
      this.media?.mediaSessionId === entry.mediaSessionId ? this.media.entry.media : undefined
    return {
      mediaSessionId: entry.mediaSessionId,
      entry: entry.media === undefined && known !== undefined ? { ...entry, media: known } : entry,
      positionReportedAt: entry.currentTime === undefined ? null : Date.now(),
    }
  }

  /** Ask a playing receiver where it is; a receiver that is not playing is left alone. */
  private pollMedia(): void {
    if (this.session === null || this.media?.entry.playerState !== 'PLAYING') return
    this.send(NS_MEDIA, this.session.transportId, {
      type: 'GET_STATUS',
      mediaSessionId: this.media.mediaSessionId,
      requestId: this.nextRequestId++,
    })
  }

  /**
   * The stock media app runs and this connection holds no link to it (a reconnect, or an app
   * another sender launched): connect to it and ask for its media status, so `session` and `media`
   * are known again and play, pause and seek reach it. Until that status arrives the snapshot says
   * the media is pending, not that nothing plays.
   */
  private adoptRunningApp(app: CastApplication): void {
    this.session = { appId: app.appId, sessionId: app.sessionId, transportId: app.transportId }
    this.mediaPending = true
    this.send(NS_CONNECTION, app.transportId, { type: 'CONNECT' })
    this.request(
      NS_MEDIA,
      app.transportId,
      { type: 'GET_STATUS' },
      (msg) => msg.type === 'MEDIA_STATUS',
    ).catch((err: unknown) => {
      if (this.finished) return
      this.logger.warn('cast media status not answered after adopting the app', {
        tags: { deviceId: this.deviceId },
        meta: { err: err instanceof Error ? err.message : String(err) },
      })
      this.mediaPending = false
      this.emitSnapshot()
    })
  }

  /** A CLOSE from the platform ends the connection; one from the running app only ends that app. */
  private onClosed(sourceId: string): void {
    if (sourceId === PLATFORM_RECEIVER_ID) {
      this.finish('receiver closed the connection')
      return
    }
    if (sourceId === this.session?.transportId) {
      this.logger.info('cast app closed', { tags: { deviceId: this.deviceId } })
      this.session = null
      this.media = null
      this.mediaPending = false
      this.receiver = { ...this.receiver, appId: null, sessionId: null }
      this.emitSnapshot()
      return
    }
    this.logger.debug('cast close from an unknown source ignored', {
      tags: { deviceId: this.deviceId },
      meta: { sourceId },
    })
  }

  /** A payload the schema does not know. One that answers a request fails it, so the caller is not left to the timeout. */
  private onUnrecognised(raw: unknown, namespace: string): void {
    const loose = UnrecognisedReplySchema.safeParse(raw)
    if (loose.success && loose.data.requestId !== undefined && loose.data.requestId !== 0) {
      this.logger.warn('cast reply not recognised', {
        tags: { deviceId: this.deviceId },
        meta: { namespace, type: loose.data.type, requestId: loose.data.requestId },
      })
      this.failRequest(loose.data.requestId, loose.data.type, 'unrecognised reply')
      return
    }
    this.logger.debug('cast payload ignored', {
      tags: { deviceId: this.deviceId },
      meta: { namespace, type: loose.success ? loose.data.type : null },
    })
  }

  private applyReceiverStatus(msg: Extract<CastInbound, { type: 'RECEIVER_STATUS' }>): void {
    const reported = msg.status.applications
    if (reported !== undefined) {
      const apps = reported.filter((a) => !isIdleScreenApp(a))
      const first = apps[0]
      const shown = reported[0]
      if (shown?.appId !== this.lastShownAppId) {
        this.lastShownAppId = shown?.appId
        this.logger.debug('cast receiver app changed', {
          tags: { deviceId: this.deviceId },
          meta: {
            appId: shown?.appId ?? null,
            displayName: shown?.displayName ?? null,
            isIdleScreen: shown?.isIdleScreen ?? null,
          },
        })
      }
      this.receiver = {
        ...this.receiver,
        appId: first?.appId ?? null,
        sessionId: first?.sessionId ?? null,
      }
      if (!apps.some((a) => a.sessionId === this.session?.sessionId)) {
        this.session = null
        this.media = null
        this.mediaPending = false
      }
      const stock = apps.find((a) => a.appId === DEFAULT_MEDIA_RECEIVER_APP_ID)
      if (this.session === null && !this.launching && stock !== undefined)
        this.adoptRunningApp(stock)
    }
    const vol = msg.status.volume
    if (vol) {
      this.receiver = {
        ...this.receiver,
        volume: vol.level ?? this.receiver.volume,
        muted: vol.muted ?? this.receiver.muted,
      }
    }
  }

  private settle(requestId: number | undefined, msg: CastInbound): void {
    if (requestId === undefined || requestId === 0) return
    const p = this.pending.get(requestId)
    if (!p || !p.accepts(msg)) return
    clearTimeout(p.timer)
    this.pending.delete(requestId)
    p.resolve(msg)
  }

  private failRequest(
    requestId: number | undefined,
    type: string,
    reason: string | undefined,
  ): void {
    const p = requestId === undefined ? undefined : this.pending.get(requestId)
    if (requestId === undefined || !p) {
      this.logger.warn('cast error without a request', {
        tags: { deviceId: this.deviceId },
        meta: { type, reason },
      })
      return
    }
    clearTimeout(p.timer)
    this.pending.delete(requestId)
    p.reject(new Error(`${p.type} refused: ${type}${reason ? ` (${reason})` : ''}`))
  }

  private snapshot(): CastReceiverSnapshot {
    const entry = this.media?.entry
    const state = CastPlayerStateSchema.safeParse(entry?.playerState)
    return {
      appId: this.receiver.appId,
      sessionId: this.receiver.sessionId,
      playerState: state.success ? state.data : null,
      idleReason: entry?.idleReason ?? null,
      currentTimeMs: entry?.currentTime !== undefined ? Math.round(entry.currentTime * 1000) : null,
      positionReportedAtMs:
        entry?.currentTime !== undefined ? (this.media?.positionReportedAt ?? null) : null,
      mediaPending: this.mediaPending,
      durationMs:
        entry?.media?.duration !== undefined ? Math.round(entry.media.duration * 1000) : null,
      contentId: entry?.media?.contentId ?? null,
      volume: this.receiver.volume,
      muted: this.receiver.muted,
    }
  }

  private emitSnapshot(): void {
    const snap = this.snapshot()
    for (const cb of this.statusListeners) cb(snap)
  }

  private beat(): void {
    if (Date.now() - this.lastHeardAt >= HEARTBEAT_TIMEOUT_MS) {
      this.logger.warn('cast receiver stopped answering', { tags: { deviceId: this.deviceId } })
      this.finish('heartbeat timeout')
      return
    }
    this.send(NS_HEARTBEAT, PLATFORM_RECEIVER_ID, { type: 'PING' })
  }

  /** Tear down once. A reason means the receiver went away (emit `gone`); null means the caller closed. */
  private finish(reason: string | null): void {
    if (this.finished) return
    this.finished = true
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
    if (this.mediaPoll) clearInterval(this.mediaPoll)
    this.mediaPoll = null
    for (const p of this.pending.values()) {
      clearTimeout(p.timer)
      p.reject(new Error(reason ?? 'connection closed'))
    }
    this.pending.clear()
    this.transport.close()
    if (reason !== null) {
      this.logger.info('cast connection gone', {
        tags: { deviceId: this.deviceId },
        meta: { reason },
      })
      for (const cb of this.goneListeners) cb()
    }
  }
}
