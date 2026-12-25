import {
  addressWithoutSecrets,
  BaseDevice,
  type DeviceContext,
  DeviceFeature,
  deviceStateRefreshCapability,
  EventCategory,
  errMsg,
  type IMediaPlayerProvider,
  type InferNativeProvider,
  isEvent,
  MEDIA_PLAYER_NOT_CONNECTED_MESSAGE,
  MEDIA_PLAYER_NOT_READ_AT,
  type MediaPlayerAcceptedFormats,
  type MediaPlayerStatus,
  mediaPlayerCapability,
  type StateRefreshPolicy,
} from '@dominevo/types'
import { type DlnaDeviceConfig, dlnaDeviceConfigSchema } from '../config.js'
import { acceptedFormats, type ReadSink, readSink, takesContentType } from '../formats.js'
import { RENDERER_IDENTITY_ORIGIN, rendererIdentity } from '../identity.js'
import { HttpError } from '../net/http.js'
import { descriptionUrl } from '../upnp/address.js'
import { didlFor } from '../upnp/didl.js'
import {
  type PositionInfo,
  RendererClient,
  type TransportInfo,
  type VolumeInfo,
} from '../upnp/renderer-client.js'
import { UpnpError } from '../upnp/soap.js'
import { DlnaPlayRefusedError } from './dlna-refusal.js'
import { DLNA_TIMING, type DlnaTiming } from './dlna-timing.js'
import {
  isActive,
  mapReading,
  OFF_STATUS,
  type Reading,
  sameStatus,
  startingStatus,
} from './status-mapping.js'

/** How often the core looks at a renderer that plays nothing, or is off. */
const IDLE_LOOK_MS = 60_000
/** Tries of the description at the present address before the renderer counts as gone from it. */
const PRESENT_TRIES = 2
/** Tries of a command a renderer refuses only because it is still opening the film. */
const BUSY_TRIES = 5
/** A position this far before the target counts as arrived: a seek lands on a key frame. */
const SEEK_TOLERANCE_MS = 15_000
/** The volume changes rarely: read on every n-th reading while playing. */
const VOLUME_EVERY = 5
/** "Invalid action", "optional action not implemented", "action not implemented": no such command. */
const NO_SUCH_COMMAND: ReadonlySet<number | null> = new Set([401, 602, 501])

/** A film the hub handed over that does not play from its start position yet. */
interface Starting {
  readonly address: string
  readonly positionMs: number
  readonly phase: 'sending' | 'waiting' | 'arriving'
  readonly shown: boolean
  readonly seekTries: number
  readonly deadline: number
}

/** What the hub handed over last, for a renderer that does not name what it plays. */
interface Handed {
  readonly address: string
  readonly durationMs: number | null
}

type RendererAddress = Pick<DlnaDeviceConfig, 'host' | 'location'>

function hostOf(address: RendererAddress): string {
  return URL.canParse(address.location) ? new URL(address.location).host : address.host
}

const NO_VOLUME: VolumeInfo = { level: null, muted: null }

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function sameFile(a: string, b: string): boolean {
  return addressWithoutSecrets(a) === addressWithoutSecrets(b)
}

/**
 * A DLNA renderer as a media player. The renderer is asked, never listened to. While nothing plays
 * the core's refresh scheduler looks once a minute (`device-state-refresh`). While something plays or
 * loads the device asks on a timer of its own, every second or two: the scheduler runs a device at
 * one fixed cadence, and a film needs a much faster one for as long as it lasts.
 */
export class DlnaPlayerDevice extends BaseDevice<typeof dlnaDeviceConfigSchema> {
  readonly features: readonly DeviceFeature[] = [
    DeviceFeature.MediaPlayerPlayMedia,
    DeviceFeature.MediaPlayerSeek,
    DeviceFeature.MediaPlayerStop,
    DeviceFeature.MediaPlayerVolume,
    DeviceFeature.MediaPlayerMute,
    DeviceFeature.MediaPlayerAcceptedFormats,
  ]

  private client: RendererClient | null = null
  private starting: Starting | null = null
  private handed: Handed | null = null
  private stoppedByHub = false
  private startFailed = false
  /** Something played or loaded at the last reading, whoever started it. */
  private busy = false
  private sink: ReadSink | null = null
  private volume: VolumeInfo = NO_VOLUME
  private readings = 0
  private missingSince: number | null = null
  private unreachableTold = false
  private addressSilenceTold = false
  /** Where the renderer was before it moved: it goes back when the new address falls silent. */
  private former: RendererAddress | null = null
  private conflictTold = false
  /** Bumped by every command that decides what plays, so an older one stops acting. */
  private turn = 0
  /** Bumped when the renderer is let go, so a reading under way does not write. */
  private generation = 0
  private running: Promise<void> = Promise.resolve()
  private queued: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private removed = false
  private enabled: boolean
  private unsubscribe: readonly (() => void)[] = []

  constructor(
    ctx: DeviceContext,
    private readonly timing: DlnaTiming = DLNA_TIMING,
  ) {
    super(ctx, dlnaDeviceConfigSchema, { type: ctx.deviceMeta.type })
    this.ctx.registerNativeCap(mediaPlayerCapability, this.buildProvider())
    this.ctx.registerNativeCap(deviceStateRefreshCapability, this.buildRefreshProvider(), {
      stateRefresh: this.refreshPolicy(),
    })
    this.runtimeState.setCapState('media-player', OFF_STATUS)
    this.enabled = !this.disabled
  }

  override async onActivate(): Promise<void> {
    this.unsubscribe = [
      this.ctx.eventBus.subscribe({ category: EventCategory.DeviceEnabled }, (event) => {
        if (isEvent(event, EventCategory.DeviceEnabled) && event.data.deviceId === this.id) {
          this.log('info', 'dlna renderer enabled')
          this.enabled = true
          void this.refresh()
        }
      }),
      this.ctx.eventBus.subscribe({ category: EventCategory.DeviceDisabled }, (event) => {
        if (isEvent(event, EventCategory.DeviceDisabled) && event.data.deviceId === this.id) {
          this.log('info', 'dlna renderer disabled, no longer asked')
          this.enabled = false
          this.letGo()
          this.publish({ ...OFF_STATUS, lastChangedAt: Date.now() })
          this.markOnline(false)
        }
      }),
    ]
    void this.declareIdentity()
    if (!this.enabled) {
      this.log('info', 'dlna renderer disabled, not asked')
      this.publish({ ...OFF_STATUS, lastChangedAt: Date.now() })
      return
    }
    // Not awaited: a renderer that is off must not hold up the others at boot.
    void this.refresh()
  }

  override async removeDevice(): Promise<void> {
    this.removed = true
    for (const off of this.unsubscribe) off()
    this.unsubscribe = []
    this.letGo()
    await super.removeDevice()
  }

  /**
   * Something that calls itself this renderer was seen, here. An id can be copied and an address can
   * change, and the protocol proves neither, so the present address has the first word: the device
   * moves only when nothing plays and that address no longer leads to the renderer. It stands in the
   * line of the readings, so no reading runs against an address that is being changed.
   */
  seenAt(seen: RendererAddress): Promise<void> {
    const turn = this.running.then(() => this.considerAddress(seen))
    this.running = turn.catch(() => undefined)
    return turn
  }

  private async considerAddress(seen: RendererAddress): Promise<void> {
    if (this.removed || !this.enabled) return
    const { host, location } = this.config.values
    const present: RendererAddress = { host, location }
    if (host === seen.host && location === seen.location) {
      if (this.client === null) await this.readAndSchedule()
      return
    }
    const hosts = { present: hostOf(present), other: hostOf(seen) }
    if (this.inUse()) {
      this.log('debug', 'dlna renderer seen at another address, not followed while it plays', hosts)
      return
    }
    if (await this.answersAtPresentAddress()) {
      if (this.client === null) await this.readAndSchedule()
      if (hosts.present === hosts.other || this.conflictTold) return
      this.conflictTold = true
      this.log('warn', 'two addresses answer as this dlna renderer, the present one is kept', hosts)
      return
    }
    // A film may have begun, or the device been switched off, while the present address was asked.
    if (this.removed || !this.enabled || this.inUse()) return
    await this.moveTo(seen, 'the present address no longer answers as this renderer')
    const { former } = this
    this.former = former?.host === seen.host && former.location === seen.location ? null : present
    this.letGo()
    await this.readAndSchedule()
  }

  private inUse(): boolean {
    return this.busy || this.starting !== null
  }

  private async moveTo(next: RendererAddress, why: string): Promise<void> {
    const from = hostOf(this.config.values)
    await this.config.setAll({ host: next.host, location: next.location })
    this.conflictTold = false
    void this.declareIdentity()
    this.log('info', 'dlna renderer moved to another address', { from, to: hostOf(next), why })
  }

  /** One lost answer is not a renderer that is gone, so a failure is asked about once more. */
  private async answersAtPresentAddress(): Promise<boolean> {
    for (let tries = 1; ; tries += 1) {
      try {
        return (await this.openClient(this.config.values)) !== null
      } catch (err) {
        if (tries < PRESENT_TRIES) {
          await pause(this.timing.startingMs)
          continue
        }
        this.log('debug', 'dlna renderer does not answer at its present address', {
          error: errMsg(err),
        })
        return false
      }
    }
  }

  private log(level: 'debug' | 'info' | 'warn', msg: string, meta?: Record<string, unknown>): void {
    this.ctx.logger[level](msg, { tags: { deviceId: this.id }, ...(meta ? { meta } : {}) })
  }

  private status(): MediaPlayerStatus {
    return this.runtimeState.getCapState<MediaPlayerStatus>('media-player') ?? OFF_STATUS
  }

  /** Never rejects. */
  private async declareIdentity(): Promise<void> {
    await this.declareIdentifiers(rendererIdentity(this.config.values), {
      originByKey: RENDERER_IDENTITY_ORIGIN,
    })
  }

  private publish(next: MediaPlayerStatus): void {
    const now = this.status()
    // The first reading is news even when it says what the placeholder says: off.
    const isFirst = now.lastChangedAt === MEDIA_PLAYER_NOT_READ_AT
    if (isFirst || !sameStatus(now, next)) this.runtimeState.setCapState('media-player', next)
  }

  /** Forget the renderer's present state and stop asking; a later `refresh` starts clean. */
  private letGo(): void {
    this.generation += 1
    this.turn += 1
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.client = null
    this.starting = null
    this.handed = null
    this.stoppedByHub = false
    this.startFailed = false
    this.busy = false
    this.volume = NO_VOLUME
    this.readings = 0
    this.missingSince = null
  }

  // ── Asking ──────────────────────────────────────────────────────────────

  /** One reading after the one under way, shared by everybody who asks meanwhile. Never rejects. */
  private refresh(): Promise<void> {
    if (this.queued !== null) return this.queued
    const next = this.running.then(async () => {
      this.queued = null
      await this.readAndSchedule()
    })
    this.queued = next
    this.running = next
    return next
  }

  private async readAndSchedule(): Promise<void> {
    if (this.removed || !this.enabled) return
    const generation = this.generation
    try {
      await this.read(generation)
      if (generation === this.generation) this.missingSince = null
    } catch (err) {
      if (generation === this.generation) this.onNoAnswer(err)
    }
    if (this.removed || !this.enabled) return
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    const delay = this.nextDelay()
    if (delay === null) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.refresh()
    }, delay)
  }

  /** When to ask again by itself; `null` leaves it to the core's next look. */
  private nextDelay(): number | null {
    if (this.missingSince !== null) return this.timing.missingMs
    if (this.client === null) return null
    if (this.starting !== null) return this.timing.startingMs
    return this.busy ? this.timing.activeMs : null
  }

  /** The renderer at an address, checked to be this one: an address can pass to another device. */
  private async openClient(address: RendererAddress): Promise<RendererClient | null> {
    const url = descriptionUrl(address.location, address.host)
    if (url === null) throw new Error('the description address is not on the renderer')
    return RendererClient.connect(url, this.config.values.udn)
  }

  private async connect(generation: number): Promise<RendererClient> {
    let failure: unknown
    try {
      const client = await this.openClient(this.config.values)
      if (client !== null) return client
      failure = new Error('another device answers at the address')
    } catch (err) {
      failure = err
    }
    const { former } = this
    if (former === null || generation !== this.generation) throw failure
    const back = await this.openClient(former).catch(() => null)
    if (back === null || generation !== this.generation) throw failure
    await this.moveTo(former, 'it answers at its former address again')
    this.former = null
    return back
  }

  private async read(generation: number): Promise<void> {
    let client = this.client
    if (client === null) {
      client = await this.connect(generation)
      if (generation !== this.generation) return
      this.client = client
      this.unreachableTold = false
      this.log('info', 'dlna renderer reachable', { host: this.config.values.host })
    }
    const transport = await client.transportInfo()
    const position = isActive(transport.state) ? await this.readPosition(client) : null
    if (this.readings % VOLUME_EVERY === 0 || !isActive(transport.state))
      this.volume = await this.readVolume(client)
    if (generation !== this.generation) return
    this.readings += 1
    this.busy = isActive(transport.state)
    this.markOnline(true)
    if (this.starting !== null && (await this.advanceStart(client, transport, position))) {
      if (generation !== this.generation) return
      this.publish(
        startingStatus(
          this.starting?.shown === true ? this.starting.address : null,
          this.volume,
          Date.now(),
        ),
      )
      return
    }
    if (generation === this.generation) this.apply({ transport, position, volume: this.volume })
  }

  private async readPosition(client: RendererClient): Promise<PositionInfo> {
    let position: PositionInfo = { uri: null, positionMs: null, durationMs: null }
    try {
      position = await client.positionInfo()
    } catch (err) {
      if (!(err instanceof UpnpError)) throw err
      this.log('debug', 'dlna renderer does not say where it is', { error: errMsg(err) })
    }
    if (position.uri !== null) return position
    try {
      const uri = await client.currentUri()
      if (uri !== null) return { ...position, uri }
    } catch (err) {
      if (err instanceof HttpError) throw err
    }
    return { ...position, uri: this.handedAddress(position) }
  }

  /**
   * The renderer plays and names nothing. What the hub handed over stands for it until it stops or
   * the length changes, which is what another sender's film would show.
   */
  private handedAddress(position: PositionInfo): string | null {
    if (this.starting !== null)
      return this.starting.phase === 'sending' ? null : this.starting.address
    const handed = this.handed
    if (handed === null) return null
    if (
      handed.durationMs !== null &&
      position.durationMs !== null &&
      Math.abs(handed.durationMs - position.durationMs) > 2_000
    ) {
      this.log('info', 'dlna renderer plays something of another length, no longer ours')
      this.handed = null
      return null
    }
    if (!this.addressSilenceTold) {
      this.addressSilenceTold = true
      this.log(
        'info',
        'dlna renderer does not name what it plays, the last film sent stands for it',
      )
    }
    this.handed = { ...handed, durationMs: handed.durationMs ?? position.durationMs }
    return handed.address
  }

  private async readVolume(client: RendererClient): Promise<VolumeInfo> {
    try {
      return await client.volume()
    } catch (err) {
      if (err instanceof HttpError) throw err
      this.log('debug', 'dlna renderer volume not readable', { error: errMsg(err) })
      return NO_VOLUME
    }
  }

  private apply(reading: Reading): void {
    const before = this.status()
    const { transport } = reading
    const next = mapReading(
      { ...reading, transport: { ...transport, failed: transport.failed || this.startFailed } },
      before,
      this.stoppedByHub,
      Date.now(),
    )
    this.startFailed = false
    if (next.state === 'idle') {
      if (before.state !== 'idle' && before.state !== 'off')
        this.log('info', 'dlna renderer stopped playing', {
          reason: next.idleReason,
          by: this.stoppedByHub ? 'hub' : 'renderer',
        })
      this.handed = null
      this.stoppedByHub = false
    }
    this.publish(next)
  }

  /**
   * A renderer that is switched off just stops answering. The last state stands for a moment, so a
   * lost packet is not a TV switched off; then the player reads as off.
   */
  private onNoAnswer(err: unknown): void {
    const now = Date.now()
    if (this.client === null) {
      if (!this.unreachableTold) {
        this.unreachableTold = true
        this.log('info', 'dlna renderer does not answer', { error: errMsg(err) })
      }
      this.missingSince = null
      // It was asked and is not there: that is its first reading.
      if (this.status().lastChangedAt === MEDIA_PLAYER_NOT_READ_AT)
        this.publish({ ...OFF_STATUS, lastChangedAt: now })
      this.markOnline(false)
      return
    }
    if (this.missingSince === null) {
      this.missingSince = now
      this.log('info', 'dlna renderer stopped answering', { error: errMsg(err) })
      return
    }
    if (now - this.missingSince < this.timing.offAfterMs) return
    this.log('info', 'dlna renderer is gone, reading as off')
    this.letGo()
    this.unreachableTold = true
    this.publish({ ...OFF_STATUS, lastChangedAt: now })
    this.markOnline(false)
  }

  // ── Starting a film ─────────────────────────────────────────────────────

  /**
   * One step of a start: wait for the renderer to play, ask for the start position, wait for it to
   * arrive there. False once it is over, whatever way; every way is logged. Each wait is bounded.
   */
  private async advanceStart(
    client: RendererClient,
    transport: TransportInfo,
    position: PositionInfo | null,
  ): Promise<boolean> {
    const start = this.starting
    if (start === null) return false
    if (start.phase === 'sending') return true
    const now = Date.now()
    const plays =
      (transport.state === 'playing' || transport.state === 'paused') &&
      position !== null &&
      position.uri !== null &&
      sameFile(position.uri, start.address)
    // The length it shows now is the film's own: a later one of another length is not this film.
    if (plays) this.handed = { address: start.address, durationMs: position?.durationMs ?? null }
    if (start.phase === 'arriving') {
      const at = plays ? (position?.positionMs ?? null) : null
      if (at !== null && at >= start.positionMs - SEEK_TOLERANCE_MS)
        return this.endStart('dlna film plays from its start position', { positionMs: at })
      if (now < start.deadline) return true
      return this.endStart('dlna film: the start position was not confirmed in time', {
        wantedMs: start.positionMs,
        positionMs: at,
      })
    }
    if (!plays) {
      if (now < start.deadline && !(transport.failed && transport.state === 'idle')) return true
      this.startFailed = true
      return this.endStart('dlna film did not start playing', { failed: transport.failed })
    }
    if (start.positionMs === 0 && !start.shown)
      return this.endStart('dlna film plays from the beginning')
    return this.seekToStart(client, start)
  }

  private async seekToStart(client: RendererClient, start: Starting): Promise<boolean> {
    const still = (): boolean => this.starting === start
    try {
      await client.seek(start.positionMs)
      if (still())
        this.starting = {
          ...start,
          shown: true,
          phase: 'arriving',
          deadline: Date.now() + this.timing.seekWaitMs,
        }
      return this.starting !== null
    } catch (err) {
      if (!still()) return this.starting !== null
      const code = err instanceof UpnpError ? err.code : null
      const never = err instanceof UpnpError && NO_SUCH_COMMAND.has(code)
      if (never || start.seekTries + 1 >= BUSY_TRIES)
        return this.endStart('dlna film plays from the beginning: the seek was refused', {
          wantedMs: start.positionMs,
          seekable: !never,
          error: errMsg(err),
        })
      this.starting = { ...start, shown: true, seekTries: start.seekTries + 1 }
      return true
    }
  }

  private endStart(message: string, meta?: Record<string, unknown>): false {
    this.starting = null
    this.log('info', message, meta)
    return false
  }

  private async playMedia(
    input: Parameters<NonNullable<IMediaPlayerProvider['playMedia']>>[0],
  ): Promise<void> {
    const { contentType, mediaId } = input
    if (contentType === undefined)
      throw this.refusal('content-type-required', 'a renderer must be told the type of the file')
    if (!/^https?:\/\//i.test(mediaId) || !URL.canParse(mediaId))
      throw this.refusal('not-an-address', 'a renderer plays only a web address')
    const client = await this.requireClient('playMedia')
    const sink = await this.readFormats(client)
    if (!takesContentType(sink, contentType))
      throw this.refusal('format', `the renderer does not take ${contentType}`)
    if (input.audioTrackIndex !== undefined)
      this.log('info', 'audioTrackIndex not applied: the renderer picks the audio track', {
        audioTrackIndex: input.audioTrackIndex,
      })
    const { subtitleFormats } = acceptedFormats(sink).formats
    const chosen = input.subtitles?.[input.activeSubtitleIndex ?? -1]
    if (chosen !== undefined && !subtitleFormats.includes(chosen.format))
      this.log('info', 'dlna subtitles left out: the renderer does not take them')
    const metadata = didlFor({
      url: mediaId,
      contentType,
      mediaType: input.mediaType,
      title: input.title,
      imageUrl: input.imageUrl,
      subtitleUrls:
        chosen !== undefined && subtitleFormats.includes(chosen.format) ? [chosen.url] : [],
    })
    await this.send(client, mediaId, metadata, input.startPositionMs ?? 0)
  }

  private async send(
    client: RendererClient,
    address: string,
    metadata: string,
    positionMs: number,
  ): Promise<void> {
    this.turn += 1
    const turn = this.turn
    const sending: Starting = {
      address,
      positionMs,
      phase: 'sending',
      shown: false,
      seekTries: 0,
      deadline: 0,
    }
    this.starting = sending
    this.stoppedByHub = false
    try {
      if (await this.isBusy(client)) await this.stopQuietly(client)
      this.requireTurn(turn)
      await client.load(address, metadata)
      this.requireTurn(turn)
      await this.playWhenReady(client, turn)
      this.requireTurn(turn)
    } catch (err) {
      if (this.starting === sending) this.starting = null
      this.log('warn', 'dlna film not handed over', { error: errMsg(err) })
      void this.refresh()
      throw err
    }
    this.starting = {
      ...sending,
      phase: 'waiting',
      deadline: Date.now() + this.timing.playWaitMs,
    }
    this.handed = { address, durationMs: null }
    this.publish(startingStatus(null, this.volume, Date.now()))
    this.log('info', 'dlna film handed over', { startPositionMs: positionMs })
    void this.refresh()
  }

  /** The first thing asked for a new film: a renderer that does not answer it is not connected. */
  private async isBusy(client: RendererClient): Promise<boolean> {
    try {
      return isActive((await client.transportInfo()).state)
    } catch (err) {
      if (!(err instanceof HttpError)) throw err
      throw this.refusal('not-connected', `${MEDIA_PLAYER_NOT_CONNECTED_MESSAGE} (playMedia)`)
    }
  }

  /** Many renderers take a new film only when stopped; one that says it cannot stop is asked anyway. */
  private async stopQuietly(client: RendererClient): Promise<void> {
    try {
      await client.stop()
    } catch (err) {
      if (err instanceof HttpError) throw err
      this.log('debug', 'dlna renderer did not stop before a new film', { error: errMsg(err) })
    }
  }

  /** A renderer that is still opening the film refuses to play it: asked again, a few times. */
  private async playWhenReady(client: RendererClient, turn: number): Promise<void> {
    for (let tries = 1; ; tries += 1) {
      try {
        await client.play()
        return
      } catch (err) {
        if (!(err instanceof UpnpError) || tries >= BUSY_TRIES) throw err
        await pause(this.timing.startingMs)
        this.requireTurn(turn)
      }
    }
  }

  private requireTurn(turn: number): void {
    if (turn !== this.turn) throw new Error('another command took the renderer meanwhile')
  }

  // ── Commands ────────────────────────────────────────────────────────────

  private refusal(reason: DlnaPlayRefusedError['reason'], message: string): DlnaPlayRefusedError {
    this.log('warn', 'dlna command refused, nothing was sent', { reason })
    return new DlnaPlayRefusedError(reason, message)
  }

  /** A renderer that was off may have come back since the last look: it is asked once more. */
  private async requireClient(action: string): Promise<RendererClient> {
    if (this.client === null || this.missingSince !== null) await this.refresh()
    if (this.client === null || this.missingSince !== null)
      throw this.refusal('not-connected', `${MEDIA_PLAYER_NOT_CONNECTED_MESSAGE} (${action})`)
    return this.client
  }

  private async command(
    action: string,
    run: (client: RendererClient) => Promise<void>,
  ): Promise<void> {
    const client = await this.requireClient(action)
    try {
      await run(client)
    } catch (err) {
      this.log('warn', 'dlna command failed', { action, error: errMsg(err) })
      throw err
    } finally {
      void this.refresh()
    }
  }

  private async stop(): Promise<void> {
    await this.command('stop', async (client) => {
      this.turn += 1
      this.starting = null
      this.stoppedByHub = true
      try {
        await client.stop()
      } catch (err) {
        // A renderer with nothing to stop refuses it, and is what was asked for.
        if (!(err instanceof UpnpError) || isActive((await client.transportInfo()).state)) throw err
        this.log('debug', 'dlna renderer had nothing to stop')
      }
    })
  }

  private async seek(positionMs: number): Promise<void> {
    const start = this.starting
    if (start !== null && start.phase !== 'sending') {
      // The film is still on its way to a position: this is the position it goes to now.
      this.starting = {
        ...start,
        positionMs,
        phase: 'waiting',
        seekTries: 0,
        deadline: Date.now() + this.timing.playWaitMs,
      }
      void this.refresh()
      return
    }
    await this.command('seek', (client) => client.seek(positionMs))
  }

  private async setVolume(change: (client: RendererClient) => Promise<void>): Promise<void> {
    await this.command('volume', async (client) => {
      await change(client)
      this.volume = await this.readVolume(client)
      this.readings = 0
    })
  }

  /** What the renderer lists, asked every time: the last answer stands in when it fails. */
  private async readFormats(client: RendererClient): Promise<ReadSink> {
    try {
      this.sink = readSink((await client.sinkProtocols()) ?? '')
    } catch (err) {
      this.log('info', 'dlna formats not readable', {
        error: errMsg(err),
        using: this.sink === null ? 'the plainest' : 'the last answer',
      })
    }
    return this.sink ?? readSink('')
  }

  /**
   * Asked right before somebody sends a film, so the renderer is read too: what another sender
   * started since the last look must show before the hub decides whether the renderer is free.
   */
  private async getAcceptedFormats(): Promise<MediaPlayerAcceptedFormats> {
    await this.refresh()
    const sink = this.client === null ? this.sink : await this.readFormats(this.client)
    const { formats, source } = acceptedFormats(sink ?? readSink(''))
    if (source === 'assumed')
      this.log(
        'info',
        'dlna renderer does not say which films it takes, the plainest are assumed',
        {
          containers: formats.containers,
          videoCodecs: formats.videoCodecs,
          audioCodecs: formats.audioCodecs,
        },
      )
    return formats
  }

  private refreshPolicy(): StateRefreshPolicy {
    return {
      integrationId: this.stableId,
      minIntervalMs: IDLE_LOOK_MS,
      batch: false,
      push: 'none',
    }
  }

  /** A renderer that is off is a state, not a failed read: the look never throws for it. */
  private buildRefreshProvider(): InferNativeProvider<typeof deviceStateRefreshCapability> {
    return {
      refresh: async () => {
        await this.refresh()
        return { ok: true }
      },
      resubscribe: async () => ({ ok: true }),
    }
  }

  private buildProvider(): InferNativeProvider<typeof mediaPlayerCapability> {
    return {
      getStatus: async () => this.status(),
      play: () => this.command('play', (client) => client.play()),
      pause: () => this.command('pause', (client) => client.pause()),
      stop: () => this.stop(),
      seek: ({ position }) => this.seek(position),
      setVolume: ({ volumeLevel }) => this.setVolume((client) => client.setVolume(volumeLevel)),
      setMute: ({ muted }) => this.setVolume((client) => client.setMuted(muted)),
      playMedia: (input) => this.playMedia(input),
      getAcceptedFormats: () => this.getAcceptedFormats(),
    }
  }
}
