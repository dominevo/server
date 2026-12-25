import {
  addressWithoutSecrets,
  BaseDevice,
  type DeviceContext,
  DeviceFeature,
  EventCategory,
  errMsg,
  type IMediaPlayerProvider,
  MEDIA_PLAYER_NOT_CONNECTED_MESSAGE,
  MEDIA_PLAYER_NOT_READ_AT,
  type IScopedLogger,
  type InferNativeProvider,
  type MediaPlayerStatus,
  isEvent,
  mediaPlayerCapability,
} from '@dominevo/types'
import { CastConnection, openTlsTransport } from '../cast/connection.js'
import {
  DEFAULT_MEDIA_RECEIVER_APP_ID,
  type CastLoadRequest,
  type CastReceiverSnapshot,
} from '../cast/messages.js'
import { type ChromecastDeviceConfig, chromecastDeviceConfigSchema } from '../config.js'
import { acceptedFormatsForModel } from '../formats.js'
import { type ReadReceiverMac, readReceiverMac, receiverIdentity } from '../identity.js'
import { mapSnapshot } from './status-mapping.js'

/** How long a receiver may stay unreachable before the player reads as off. */
export const OFFLINE_AFTER_GONE_MS = 60_000
/** The first wait before a reconnect; each failure doubles it up to the cap. */
export const RECONNECT_START_MS = 2_000
export const RECONNECT_MAX_MS = 60_000

/** The part of a connection the device drives; the spec supplies a fake. */
export type CastLink = Pick<
  CastConnection,
  | 'connect'
  | 'launchDefaultReceiver'
  | 'load'
  | 'play'
  | 'pause'
  | 'seek'
  | 'stop'
  | 'setVolume'
  | 'setMuted'
  | 'onStatus'
  | 'onGone'
  | 'close'
>

export type CastLinkFactory = (
  host: string,
  port: number,
  deviceId: number,
  logger: IScopedLogger,
) => Promise<CastLink>

export const openCastLink: CastLinkFactory = async (host, port, deviceId, logger) =>
  new CastConnection(await openTlsTransport(host, port), logger, deviceId)

/** A play request the receiver cannot be given honestly. */
export class CastPlayRefusedError extends Error {
  constructor(
    readonly reason: 'content-type-required' | 'not-connected',
    message: string,
  ) {
    super(message)
    this.name = 'CastPlayRefusedError'
  }
}

const COLD_STATUS: MediaPlayerStatus = mapOff()

function mapOff(): MediaPlayerStatus {
  return {
    state: 'off',
    stateSource: 'reported',
    assumedFields: [],
    volumeLevel: null,
    isMuted: null,
    muteReadback: false,
    source: '',
    availableSources: [],
    sources: [],
    keys: [],
    currentMedia: null,
    position: null,
    duration: null,
    shuffle: null,
    repeat: null,
    positionUpdatedAt: null,
    contentId: null,
    idleReason: null,
    lastChangedAt: MEDIA_PLAYER_NOT_READ_AT,
  }
}

/**
 * A cast receiver as a media player. One connection to the receiver at a time; its snapshots are
 * written to the `media-player` slice. A receiver that goes away is retried with a bounded
 * backoff and reads as `off` once it has been gone for a minute.
 */
export class ChromecastPlayerDevice extends BaseDevice<typeof chromecastDeviceConfigSchema> {
  readonly features: readonly DeviceFeature[] = [
    DeviceFeature.MediaPlayerPlayMedia,
    DeviceFeature.MediaPlayerSeek,
    DeviceFeature.MediaPlayerStop,
    DeviceFeature.MediaPlayerVolume,
    DeviceFeature.MediaPlayerMute,
    DeviceFeature.MediaPlayerAcceptedFormats,
  ]

  private link: CastLink | null = null
  /** The generation of the connect in flight, or null; a second connect while one is open or in flight is parked. */
  private connectingGeneration: number | null = null
  /** True once this link launched the stock app and no snapshot has said it left. */
  private appRunning = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private offTimer: ReturnType<typeof setTimeout> | null = null
  private failures = 0
  private removed = false
  /** Operator switch: starts from the construction-time flag, then follows enable/disable events. */
  private enabled: boolean
  private unsubscribeEnabled: Array<() => void> = []
  /** Bumped per link so a late callback of a replaced link is ignored. */
  private generation = 0

  constructor(
    ctx: DeviceContext,
    private readonly openLink: CastLinkFactory = openCastLink,
    private readonly readMac: ReadReceiverMac = readReceiverMac,
  ) {
    super(ctx, chromecastDeviceConfigSchema, { type: ctx.deviceMeta.type })
    this.ctx.registerNativeCap(mediaPlayerCapability, this.buildProvider())
    this.runtimeState.setCapState('media-player', COLD_STATUS)
    this.enabled = !this.disabled
  }

  override async onActivate(): Promise<void> {
    this.unsubscribeEnabled = [
      this.ctx.eventBus.subscribe({ category: EventCategory.DeviceEnabled }, (event) => {
        if (isEvent(event, EventCategory.DeviceEnabled) && event.data.deviceId === this.id) {
          this.log('info', 'cast receiver enabled, connecting')
          this.enabled = true
          void this.connectNow()
        }
      }),
      this.ctx.eventBus.subscribe({ category: EventCategory.DeviceDisabled }, (event) => {
        if (isEvent(event, EventCategory.DeviceDisabled) && event.data.deviceId === this.id) {
          this.log('info', 'cast receiver disabled, closing the connection')
          this.enabled = false
          this.dropLink()
          this.runtimeState.setCapState('media-player', {
            ...COLD_STATUS,
            lastChangedAt: Date.now(),
          })
          this.markOnline(false)
        }
      }),
    ]
    if (!this.enabled) {
      // The flag is read once at construction; a later enable arrives as an event (above).
      this.log('info', 'cast receiver disabled, not connecting')
      this.runtimeState.setCapState('media-player', { ...COLD_STATUS, lastChangedAt: Date.now() })
      return
    }
    await this.connectNow()
  }

  override async removeDevice(): Promise<void> {
    this.removed = true
    for (const off of this.unsubscribeEnabled) off()
    this.unsubscribeEnabled = []
    this.dropLink()
    await super.removeDevice()
  }

  /**
   * A newer sighting of this receiver. A changed address is kept and the next connection uses it;
   * an unchanged one does nothing.
   */
  async updateReceiverAddress(seen: Pick<ChromecastDeviceConfig, 'host' | 'port'>): Promise<void> {
    const now = this.config.values
    if (now.host === seen.host && now.port === seen.port) return
    await this.config.setAll({ host: seen.host, port: seen.port })
    this.log('info', 'cast receiver moved, reconnecting at the new address', {
      from: `${now.host}:${now.port}`,
      to: `${seen.host}:${seen.port}`,
    })
    if (this.removed) return
    this.clearReconnect()
    this.failures = 0
    this.generation += 1
    this.link?.close()
    this.link = null
    this.connectingGeneration = null
    this.appRunning = false
    await this.connectNow()
  }

  private log(level: 'debug' | 'info' | 'warn', msg: string, meta?: Record<string, unknown>): void {
    this.ctx.logger[level](msg, { tags: { deviceId: this.id }, ...(meta ? { meta } : {}) })
  }

  /** Close the connection and stop every timer; a later `connectNow` starts clean. */
  private dropLink(): void {
    this.clearTimers()
    this.generation += 1
    this.link?.close()
    this.link = null
    this.connectingGeneration = null
    this.appRunning = false
    this.failures = 0
  }

  private async connectNow(): Promise<void> {
    if (this.removed || !this.enabled) return
    // A link that is open, or one being opened, is the connection: a second one would orphan it.
    if (this.link !== null || this.connectingGeneration !== null) return
    const { host, port } = this.config.values
    const generation = ++this.generation
    this.connectingGeneration = generation
    let link: CastLink
    try {
      link = await this.openLink(host, port, this.id, this.ctx.logger)
    } catch (err) {
      if (generation !== this.generation) return
      this.connectingGeneration = null
      // The first failure is news; the retries behind it are not.
      this.log(this.failures === 0 ? 'warn' : 'debug', 'cast receiver unreachable', {
        host,
        port,
        attempt: this.failures,
        err: err instanceof Error ? err.message : String(err),
      })
      this.armOffTimer()
      this.scheduleReconnect()
      return
    }
    if (generation !== this.generation) {
      link.close()
      return
    }
    this.connectingGeneration = null
    let confirmed = false
    link.onStatus((s) => {
      if (generation !== this.generation) return
      if (!confirmed) {
        // The receiver answered: only now is it reachable, and only now does the backoff reset.
        confirmed = true
        this.failures = 0
        this.clearOffTimer()
        this.markOnline(true)
        void this.declareIdentity()
      }
      this.applySnapshot(s)
    })
    link.onGone(() => {
      if (generation === this.generation) this.onGone()
    })
    link.connect()
    this.link = link
    this.log('info', 'cast receiver connected', { host, port })
  }

  /** Asked whenever the receiver is reached: then it can tell its MAC. Never rejects. */
  private async declareIdentity(): Promise<void> {
    const config = this.config.values
    try {
      await this.declareIdentifiers(receiverIdentity(config, await this.readMac(config.host)))
    } catch (err) {
      this.log('info', 'cast receiver did not tell its MAC', { error: errMsg(err) })
      await this.declareIdentifiers(receiverIdentity(config, null), { unread: ['mac'] })
    }
  }

  private onGone(): void {
    this.link = null
    this.appRunning = false
    this.log('warn', 'cast receiver connection lost')
    this.armOffTimer()
    this.scheduleReconnect()
  }

  private scheduleReconnect(): void {
    if (this.removed || this.reconnectTimer !== null) return
    const delay = Math.min(RECONNECT_START_MS * 2 ** this.failures, RECONNECT_MAX_MS)
    this.failures += 1
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      void this.connectNow()
    }, delay)
  }

  private armOffTimer(): void {
    if (this.offTimer !== null || this.removed) return
    this.offTimer = setTimeout(() => {
      this.offTimer = null
      this.log('warn', 'cast receiver gone for a minute, reading as off')
      this.runtimeState.setCapState('media-player', { ...COLD_STATUS, lastChangedAt: Date.now() })
      this.markOnline(false)
    }, OFFLINE_AFTER_GONE_MS)
  }

  private clearOffTimer(): void {
    if (this.offTimer !== null) clearTimeout(this.offTimer)
    this.offTimer = null
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
  }

  private clearTimers(): void {
    this.clearOffTimer()
    this.clearReconnect()
  }

  private applySnapshot(s: CastReceiverSnapshot): void {
    if (s.appId !== DEFAULT_MEDIA_RECEIVER_APP_ID) this.appRunning = false
    const previous = this.runtimeState.getCapState<MediaPlayerStatus>('media-player') ?? null
    this.runtimeState.setCapState('media-player', mapSnapshot(s, Date.now(), previous))
  }

  private requireLink(action: string): CastLink {
    if (this.link === null) {
      this.log('warn', 'cast command refused: receiver not connected', { action })
      throw new CastPlayRefusedError(
        'not-connected',
        `${MEDIA_PLAYER_NOT_CONNECTED_MESSAGE} (${action})`,
      )
    }
    return this.link
  }

  private async playMedia(input: Parameters<NonNullable<IMediaPlayerProvider['playMedia']>>[0]) {
    const { contentType } = input
    if (contentType === undefined) {
      this.log('warn', 'playMedia refused: contentType is required', {
        mediaId: addressWithoutSecrets(input.mediaId),
      })
      throw new CastPlayRefusedError(
        'content-type-required',
        'a cast load needs a contentType; the receiver cannot guess the container',
      )
    }
    const link = this.requireLink('playMedia')
    if (input.audioTrackIndex !== undefined) {
      this.log('warn', 'audioTrackIndex not applied: the receiver picks the audio track', {
        audioTrackIndex: input.audioTrackIndex,
      })
    }
    if (!this.appRunning) {
      await link.launchDefaultReceiver()
      this.appRunning = true
    }
    const request: CastLoadRequest = {
      mediaId: input.mediaId,
      contentType,
      startPositionMs: input.startPositionMs,
      title: input.title,
      imageUrl: input.imageUrl,
      subtitles: input.subtitles,
      activeSubtitleIndex: input.activeSubtitleIndex,
    }
    await link.load(request)
  }

  private buildProvider(): InferNativeProvider<typeof mediaPlayerCapability> {
    return {
      getStatus: async () =>
        this.runtimeState.getCapState<MediaPlayerStatus>('media-player') ?? COLD_STATUS,
      play: async () => this.requireLink('play').play(),
      pause: async () => this.requireLink('pause').pause(),
      stop: async () => this.requireLink('stop').stop(),
      seek: async ({ position }) => this.requireLink('seek').seek(position),
      setVolume: async ({ volumeLevel }) =>
        this.requireLink('setVolume').setVolume(volumeLevel / 100),
      setMute: async ({ muted }) => this.requireLink('setMute').setMuted(muted),
      playMedia: async (input) => this.playMedia(input),
      getAcceptedFormats: async () => acceptedFormatsForModel(this.config.values.model),
    }
  }
}
