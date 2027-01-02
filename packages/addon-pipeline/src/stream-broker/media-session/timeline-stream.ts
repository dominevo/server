import {
  type CamProfile,
  errMsg,
  type HubMessage,
  type MediaAccept,
  type MediaQuality,
  type MediaReachKind,
} from '@dominevo/types'
import type { SilenceReason } from '../camera-sound/sound-frame.js'
import type { ClipEvents, ClipInfo, ClipPlayer, ClipViewer } from './clip-source.js'
import { heard } from './device-answers.js'
import {
  CLIP_OPENING_MAX_MS,
  OPENING_MAX_MS,
  OPENING_WAIT_MAX_MS,
  RECORDED_OPENING_MAX_MS,
} from './limits.js'
import type { SessionLog } from './line-budget.js'
import type { LinkMeter } from './link-meter.js'
import type { LinkProbe } from './link-probe.js'
import type {
  LiveOpening,
  LiveOpenRequest,
  OpeningWait,
  OpenRefusal,
  OpenRequest,
} from './live-source.js'
import type { LivePicture } from './live-stream.js'
import {
  type AckMessage,
  type MediaStream,
  numbered,
  type StreamCommand,
  type StreamEnd,
} from './media-stream.js'
import { RecordedPictures } from './recorded-pictures.js'
import type {
  RecordedAsk,
  RecordedCommand,
  RecordedLink,
  RecordedPlayer,
  RecordedSoundFrame,
  RecordedUnit,
  RecordedViewer,
  ServedRecording,
} from './recorded-source.js'
import type { StreamLane } from './scheduler.js'
import type { SessionClock } from './session-clock.js'
import type { SoundLine } from './sound-line.js'
import type { StreamLine } from './stream-line.js'

export type OpenedLive = Extract<LiveOpening, { ok: true }>

/** Where the live pictures of a stream go that may leave them again. */
export interface LivePlace {
  readonly lane: StreamLane<LivePicture>
  readonly line: StreamLine
  readonly soundLine: SoundLine
  /** Ends what follows the attach. */
  readonly signal: AbortSignal
  /** The number of the command that took the stream back to live. */
  readonly answers?: number
}

/** Live pictures that were opened: `begin` attaches them. */
export interface LivePart {
  readonly media: MediaStream
  begin(): void
}

export interface TimelineStreamContext extends Pick<LivePlace, 'lane' | 'line' | 'soundLine'> {
  readonly request: OpenRequest
  readonly meter: LinkMeter
  readonly probe: LinkProbe
  /** What the other streams of the connection need. */
  readonly othersKbps: () => number
  readonly clock: SessionClock
  readonly logger: SessionLog
  /** Absent: this host has no recordings. */
  readonly recorded?: RecordedViewer
  /** Absent: this host reaches no clips. */
  readonly clips?: ClipViewer
  /** This host has recordings, and this person may watch those of this camera. */
  readonly hasRecordings: () => boolean
  readonly say: (message: HubMessage) => void
  readonly onNotRewritten: (reason: string) => void
  /** The opener of live pictures: a wait is told, and `signal` ends it. */
  readonly openLive: (
    request: LiveOpenRequest,
    onWait: (wait: OpeningWait) => void,
    signal: AbortSignal,
  ) => Promise<LiveOpening>
  readonly startLive: (request: LiveOpenRequest, opening: OpenedLive, place: LivePlace) => LivePart
  /** The live pictures ended, and the stream goes on without them. */
  readonly onLiveLeft: (live: MediaStream) => void
  /** The stream is over, and nobody on the page asked for it. */
  readonly fail: (end: StreamEnd) => void
  /** A stream that was to start in stored pictures does not open. `null`: its line is written. */
  readonly refuseOpen: (refusal: OpenRefusal, detail: string | null) => void
}

interface ShownLive {
  readonly media: MediaStream
  readonly abort: AbortController
}

/** One way back to live that is looked for. */
interface GoingLive {
  readonly abort: AbortController
  cancelDeadline: () => void
  /** The number of the newest `goLive`. */
  cmd: number | undefined
}

type SaidState = Extract<HubMessage, { t: 'state' }>['state']

/** The commands that only stored pictures take. */
const STORED_COMMANDS = {
  seek: true,
  scrubStart: true,
  scrubTo: true,
  scrubCommit: true,
  setRate: true,
  pause: true,
  resume: true,
  step: true,
} as const satisfies Record<RecordedCommand['t'], true>
const isStoredCommand = (command: StreamCommand): command is RecordedCommand =>
  Object.hasOwn(STORED_COMMANDS, command.t)

/** The timeline does not do that command, or not now: what it does goes on as it was. */
const CHANGED_NOTHING: ReadonlySet<OpenRefusal['reason']> = new Set([
  'command-unsupported',
  'bad-request',
])
const NO_ANSWER = { reason: 'source-unavailable', fallback: false } as const

/**
 * One stream that shows live pictures or a recording, and goes from one to the other on the same id
 * (planning#1368). Live pictures are those of every live stream; the recording is the timeline that
 * the WebRTC view uses too, behind {@link RecordedPlayer}. Here is only which of the two is shown:
 * live goes on until the first recorded picture is there. On the way back a recording stops at once,
 * with its last picture on the screen, until the first live one is there.
 *
 * A stream that starts in a clip is the same one: the clip is behind {@link ClipPlayer} until the first
 * live picture is there, and is let go then. From live pictures the way back is to the recordings.
 *
 * Sound belongs to the stream and follows what is shown: live sound ends with the last live picture,
 * and with it what this stream needs of the camera's encoder.
 */
export class TimelineStream implements MediaStream {
  private readonly pictures: RecordedPictures
  private readonly link: RecordedLink
  private live: ShownLive | null = null
  private player: RecordedPlayer | null = null
  /** The player, while the stream is on the clip it started in. */
  private clip: ClipPlayer | null = null
  private clipInfo: ClipInfo | null = null
  private clipInfoSaid = ''
  /** What the clip that was let go did, for the line of the stream. */
  private clipDid: Readonly<Record<string, unknown>> = {}
  /** The page asked for the recording last, and it is not refused. */
  private wantsRecorded = false
  /** The finger is down: its next position may be readable when the last one was not. */
  private isDragging = false
  private goingLive: GoingLive | null = null
  /** Why the recording gives no sound, `null` while it may. Told while it is what is shown. */
  private recordedSilence: SilenceReason | null = null
  /** Openers at work, those nobody waits for included. */
  private openers = 0
  private readonly idle: (() => void)[] = []
  private profile: MediaQuality
  private accept: MediaAccept
  /** What the page was told of the picture, the recorded one included. */
  private served: ServedRecording | null = null
  private servedSaid = ''
  private saidState: SaidState | null = null
  /** `false`: the page still waits for the answer to its `open`. */
  private isOpened: boolean
  private cancelOpening = (): void => {}
  /** What `opened` says of the camera. */
  private qualities: readonly CamProfile[] = []
  private readonly openedAt: number
  private closed = false

  constructor(private readonly context: TimelineStreamContext) {
    const { stream, camera: deviceId, profile } = context.request
    const { lane, line, soundLine, meter, probe, clock, logger, say, onNotRewritten } = context
    this.profile = profile
    this.accept = context.request.accept
    this.openedAt = context.clock.now()
    this.isOpened = context.request.start.kind === 'live'
    this.pictures = new RecordedPictures({
      ...{ stream, deviceId, lane, line, soundLine, meter, clock, logger, say },
      onNotRewritten,
      settled: (seq) => this.player?.settled(seq),
      source: () => (this.clip === null ? 'recorded' : 'clip'),
    })
    this.link = {
      ...{ clock, probe, othersKbps: context.othersKbps },
      heldMs: () => this.pictures.heldMs,
      kbps: () => this.pictures.needsKbps(),
    }
  }

  get showing(): MediaReachKind {
    if (this.live !== null) return 'live'
    return this.clip === null ? 'recordings' : 'clips'
  }

  /** Shows live pictures from here on: those the stream starts with, or those it comes back to. */
  startLive(request: LiveOpenRequest, opening: OpenedLive, answers?: number): LivePart {
    const { lane, line, soundLine } = this.context
    const abort = new AbortController()
    const { signal } = abort
    const place = { lane: withoutClosing(lane), line, soundLine, signal, answers }
    const part = this.context.startLive(request, opening, place)
    this.live = { media: part.media, abort }
    this.saidState = null
    return { media: this, begin: () => part.begin() }
  }

  /** For a stream that starts in stored pictures: from here on it has so long, the lookup included. */
  awaitStored(): void {
    this.saidState = 'loading'
    const isClip = this.context.request.start.kind === 'clip'
    const [maxMs, who] = isClip
      ? ([CLIP_OPENING_MAX_MS, 'the clip'] as const)
      : ([RECORDED_OPENING_MAX_MS, 'the recordings'] as const)
    this.cancelOpening = this.context.clock.after(maxMs, () =>
      this.context.refuseOpen(NO_ANSWER, `${who} did not answer`),
    )
    if (isClip) this.takeClip()
  }

  /** The qualities are known. Nothing of the camera itself was touched. */
  startStored(qualities: readonly CamProfile[]): void {
    const { start } = this.context.request
    this.qualities = qualities
    // The page moved on already, while the camera was looked up.
    if (this.isOpened || this.goingLive !== null || start.kind === 'live') return
    if (start.kind === 'recorded') {
      if (this.wantsRecorded) return
      this.wantsRecorded = true
      return this.recordings()?.open(start.atMs)
    }
    this.wantsRecorded = true
    this.clip?.open(start.offsetMs)
  }

  private takeClip(): void {
    const { request, clips, logger, soundLine } = this.context
    const { start, stream, camera: deviceId, profile, accept } = request
    if (start.kind !== 'clip') return
    const { wanted: sound } = soundLine
    const { link } = this
    const input = { stream, deviceId, profile, accept, sound, link, logger, clip: start }
    this.clip = clips?.play({ ...input, events: this.events }) ?? null
    this.player = this.clip
    if (this.clip !== null) return
    this.context.refuseOpen({ reason: 'busy', fallback: false }, 'too many clips are open')
  }

  /** Live pictures are shown: nothing of the clip is needed any more. */
  private leaveClip(): void {
    if (this.clip === null) return
    this.clipDid = this.clip.close()
    this.clip = null
    this.player = null
    this.recordedSilence = null
  }

  ack(message: AckMessage): void {
    this.pictures.ack(message)
    this.live?.media.ack(message)
  }

  arrived(): void {
    this.pictures.arrived()
    this.live?.media.arrived?.()
  }

  command(message: StreamCommand): boolean {
    const refusal = this.cannot(message)
    if (refusal !== null) {
      // A drag was refused with its first word: what the finger does then says nothing new.
      if (message.t !== 'scrubTo') this.logRefusedCommand(message.t, refusal)
      return false
    }
    switch (message.t) {
      case 'goLive':
        this.goLive(message.cmd)
        return true
      case 'setAudio':
        return this.setAudio(message.on)
      case 'warm':
        this.recordings()?.warm(message.atMs)
        return true
      case 'accept':
        this.accept = heard(this.accept, message)
        // One that is made later begins with this answer.
        this.player?.answered(message)
        this.live?.media.command(message)
        return true
      case 'setProfile':
        if (!this.wantsRecorded) return this.live?.media.command(message) ?? false
        this.profile = message.profile
        this.recordings()?.setProfile(message.profile)
        return true
      case 'seek':
      case 'scrubStart':
      // Without a drag before it, it plays from there as a `seek` does.
      case 'scrubCommit':
        this.stopGoingLive()
        this.wantsRecorded = true
        this.isDragging = message.t === 'scrubStart'
        return this.recordings()?.command(message) ?? false
      case 'scrubTo':
        if (this.isDragging) this.wantsRecorded = true
        return this.recordings()?.command(message) ?? false
      case 'setRate':
      case 'pause':
      case 'resume':
      case 'step':
        return this.wantsRecorded && (this.recordings()?.command(message) ?? false)
      default:
        return this.live?.media.command(message) ?? false
    }
  }

  needsKbps(): number {
    if (this.live !== null) return this.live.media.needsKbps()
    if (this.saidState === 'paused') return 0
    const next = this.wantsRecorded ? (this.player?.needsKbps() ?? 0) : 0
    return Math.max(this.pictures.needsKbps(), next)
  }

  /** Resolves when no opener of this stream is at work any more; `null` when there is none. */
  unfinished(): Promise<void> | null {
    return this.openers === 0 ? null : new Promise((resolve) => this.idle.push(resolve))
  }

  /** Of its live pictures, while it shows them: a recording and a clip say theirs at the end. */
  facts(): Readonly<Record<string, unknown>> {
    const openMs = Math.round(this.context.clock.now() - this.openedAt)
    return { ...this.live?.media.facts?.(), ...this.context.soundLine.facts(), openMs }
  }

  close(): Readonly<Record<string, unknown>> {
    this.closed = true
    this.cancelOpening()
    this.stopGoingLive()
    const live = this.leaveLive()
    const recorded =
      this.player === null && this.pictures.isUntouched
        ? {}
        : { ...this.pictures.close(), ...this.clipDid, ...this.player?.close() }
    this.context.lane.close()
    const openMs = Math.round(this.context.clock.now() - this.openedAt)
    return { ...live, ...recorded, ...this.context.soundLine.facts(), openMs }
  }

  /** Why what the stream shows does not take this command; it changes nothing then. */
  private cannot(message: StreamCommand): string | null {
    const isStored = isStoredCommand(message)
    if (this.clip === null) {
      const needsRecordings = isStored || message.t === 'warm'
      return needsRecordings && this.context.recorded === undefined ? 'no recordings here' : null
    }
    if (isStored) return this.clip.cannot(message)
    if (message.t === 'setProfile') return 'a clip is played in the quality it was opened with'
    return message.t === 'warm' ? 'a clip prepares no other place' : null
  }

  private logRefusedCommand(command: string, detail: string): void {
    const { request, logger } = this.context
    logger.info('media stream command refused', {
      tags: { deviceId: request.camera },
      meta: { stream: this.stream, command, reason: 'command-unsupported', detail },
    })
  }

  /** What is asked for holds for whatever the stream shows, now and later. */
  private setAudio(on: boolean): boolean {
    const { soundLine } = this.context
    if (this.live !== null) {
      const { media } = this.live
      if (!media.command({ t: 'setAudio', stream: this.stream, on })) return false
    } else soundLine.set(on)
    if (!on) this.pictures.silenced()
    this.player?.setSound(on)
    if (this.showsRecorded) this.tellSilence()
    return true
  }

  private tellSilence(): void {
    const { recordedSilence: reason } = this
    if (reason !== null) this.context.soundLine.silent(reason)
  }

  /** What plays stored pictures: the clip, or else the recordings. */
  private recordings(): RecordedPlayer | null {
    this.player ??=
      this.context.recorded?.play({
        stream: this.context.request.stream,
        deviceId: this.context.request.camera,
        profile: this.profile,
        view: this.context.request.view,
        accept: this.accept,
        sound: this.context.soundLine.wanted,
        link: this.link,
        logger: this.context.logger,
        events: this.events,
      }) ?? null
    return this.player
  }

  private readonly events: ClipEvents = {
    unit: (unit) => this.unit(unit),
    sound: (frame) => this.sound(frame),
    silence: (reason) => {
      this.recordedSilence = reason
      if (this.showsRecorded) this.tellSilence()
    },
    pushed: (seq) => this.pictures.pushed(seq),
    ready: () => this.pictures.ready(),
    state: (state) => {
      if (this.wantsRecorded) this.tellState(state)
    },
    served: (picture) => this.tellServed(picture),
    gap: (atMs, nextAtMs, cmd) => {
      if (this.closed || !this.wantsRecorded) return
      this.leaveLive()
      this.sayOpened()
      this.say({ t: 'gap', stream: this.stream, atMs, nextAtMs, ...numbered(cmd) })
    },
    ended: (cmd) => {
      if (this.closed || !this.wantsRecorded) return
      const reason = this.clip === null ? 'recording-end' : 'clip-end'
      this.pictures.end(() =>
        this.say({ t: 'ended', stream: this.stream, reason, fallback: false, ...numbered(cmd) }),
      )
    },
    refused: (command, refusal, cmd) => this.refused(command, refusal, cmd),
    info: (info) => {
      this.clipInfo = info
      this.sayClipInfo()
    },
    lost: ({ reason, detail }) => {
      if (this.closed) return
      if (this.isOpened) return this.context.fail({ reason, fallback: false, detail })
      this.context.refuseOpen(NO_ANSWER, detail)
    },
  }

  /** After `opened`, and again when more is known. */
  private sayClipInfo(): void {
    const { clip, clipInfo: info } = this
    const said = JSON.stringify(info)
    if (!this.isOpened || clip === null || info === null || said === this.clipInfoSaid) return
    this.clipInfoSaid = said
    this.say({ t: 'clipInfo', stream: this.stream, ...info })
  }

  private get stream(): number {
    return this.context.request.stream
  }

  private say(message: HubMessage): void {
    if (!this.closed) this.context.say(message)
  }

  private get showsRecorded(): boolean {
    return !this.closed && this.isOpened && this.wantsRecorded && this.live === null
  }

  private unit(unit: RecordedUnit): void {
    if (this.closed || !this.wantsRecorded) return
    this.leaveLive()
    this.sayOpened()
    this.pictures.take(unit)
  }

  private sound(frame: RecordedSoundFrame): void {
    if (this.showsRecorded) this.pictures.sound(frame)
  }

  private leaveLive(): Readonly<Record<string, unknown>> {
    const { live } = this
    if (live === null) return {}
    this.live = null
    live.abort.abort()
    const did = live.media.close()
    if (!this.closed) this.context.onLiveLeft(live.media)
    if (this.showsRecorded) this.tellSilence()
    return did
  }

  private tellState(state: SaidState): void {
    if (state === this.saidState) return
    this.saidState = state
    this.say({ t: 'state', stream: this.stream, state })
  }

  private tellServed(picture: ServedRecording): void {
    this.served = picture
    if (this.live === null) this.sayServed()
  }

  /** Once per picture that is served; a live one says it by itself. */
  private sayServed(): void {
    const said = JSON.stringify(this.served)
    if (!this.isOpened || this.served === null || said === this.servedSaid) return
    this.servedSaid = said
    this.say({ t: 'profile', stream: this.stream, ...this.served })
  }

  /** The first picture of a recording is there, or it is known that there is none at that moment. */
  private sayOpened(): void {
    if (this.isOpened) return this.sayServed()
    this.isOpened = true
    this.cancelOpening()
    const picture = this.served ?? { served: null, codecPath: 'as-is', reduced: null }
    this.servedSaid = JSON.stringify(picture)
    const recorded = this.context.hasRecordings()
    const facts = { audio: this.player?.hasSound ?? false, talk: false, recorded }
    this.say({
      t: 'opened',
      stream: this.stream,
      profiles: [...this.qualities],
      ...picture,
      ...facts,
    })
    this.sayClipInfo()
    this.tellSilence()
  }

  private refused(command: RecordedAsk, refusal: OpenRefusal, cmd: number | undefined): void {
    if (this.closed) return
    const didNothing = CHANGED_NOTHING.has(refusal.reason)
    if (!this.isOpened && !didNothing) return this.context.refuseOpen(refusal, null)
    this.say({ t: 'refused', stream: this.stream, command, ...refusal, ...numbered(cmd) })
    if (didNothing || command === 'setProfile') return
    if (this.live === null) return this.tellState('paused')
    // The live picture never stopped.
    this.wantsRecorded = false
    this.tellState('live')
  }

  private goLive(cmd: number | undefined): void {
    const { live } = this
    if (live !== null) {
      const isShown = !this.wantsRecorded && !this.isDragging
      if (!isShown) {
        this.wantsRecorded = false
        this.isDragging = false
        this.player?.stop()
      }
      if (cmd === undefined) return isShown ? undefined : this.tellState('live')
      // Nothing begins, so no `run` answers: what is true now does.
      this.saidState = null
      const state = live.media.liveState ?? 'live'
      return this.say({ t: 'state', stream: this.stream, state, cmd })
    }
    if (this.goingLive !== null) {
      this.goingLive.cmd = cmd
      return
    }
    // One that is given up may still be at work, and one more is all this stream gets. What is
    // shown goes on as it is.
    if (this.openers >= 2) return this.sayLiveRefused({ reason: 'busy', fallback: false }, cmd)
    this.wantsRecorded = false
    this.isDragging = false
    this.player?.stop()
    this.pictures.drop()
    this.tellState('loading')
    void this.findLive(cmd)
  }

  private async findLive(cmd: number | undefined): Promise<void> {
    const { request, clock, logger, soundLine } = this.context
    const abort = new AbortController()
    const going: GoingLive = { abort, cancelDeadline: () => {}, cmd }
    this.goingLive = going
    const waitFor = (ms: number): void => {
      going.cancelDeadline()
      going.cancelDeadline = clock.after(ms, () => {
        this.stopGoingLive()
        this.liveRefused(NO_ANSWER, going.cmd)
      })
    }
    waitFor(OPENING_MAX_MS)
    const told = new Set<OpeningWait>()
    const onWait = (wait: OpeningWait): void => {
      if (this.goingLive !== going || told.has(wait)) return
      told.add(wait)
      waitFor(OPENING_WAIT_MAX_MS)
      this.tellState(wait)
    }
    const start = { kind: 'live', intent: 'play' } as const
    const { profile, accept } = this
    const live: LiveOpenRequest = { ...request, profile, accept, start, audio: soundLine.wanted }
    let opening: LiveOpening = { ok: false, refusal: NO_ANSWER }
    this.openers += 1
    try {
      opening = await this.context.openLive(live, onWait, abort.signal)
    } catch (err) {
      logger.warn('media stream: the camera could not be opened', {
        tags: { deviceId: request.camera },
        meta: { stream: request.stream, error: errMsg(err) },
      })
    }
    this.openerDone()
    if (this.goingLive !== going) return opening.ok ? opening.release() : undefined
    this.goingLive = null
    going.cancelDeadline()
    if (!opening.ok) return this.liveRefused(opening.refusal, going.cmd)
    // Asked for with sound, and not wanted any more: what was begun for it ends.
    if (!soundLine.wanted) opening.sound?.release()
    this.showLive(live, opening, going.cmd)
  }

  private showLive(request: LiveOpenRequest, opening: OpenedLive, cmd: number | undefined): void {
    this.leaveClip()
    const { served, codecPath, reduced } = opening.opened
    const { auto: steps } = opening
    const auto = steps === undefined ? {} : { auto: { step: steps.start, why: 'start' } as const }
    if (this.isOpened) {
      this.say({ t: 'profile', stream: this.stream, served, codecPath, reduced, ...auto })
    } else {
      this.isOpened = true
      this.cancelOpening()
      const recorded = this.context.hasRecordings()
      this.say({ t: 'opened', stream: this.stream, ...opening.opened, recorded, ...auto })
    }
    // A recorded picture that follows has to say what it is again.
    this.servedSaid = ''
    if (this.closed) return opening.release()
    if (opening.sound === undefined) this.context.soundLine.silent('no-track')
    this.startLive(request, opening, cmd).begin()
  }

  private liveRefused(refusal: OpenRefusal, cmd: number | undefined): void {
    if (!this.isOpened) return this.context.refuseOpen(refusal, 'refused by the opener')
    this.sayLiveRefused(refusal, cmd)
    // The timeline is where it was: `resume` and `step` go on from there.
    this.wantsRecorded = true
    this.tellState('paused')
    this.tellSilence()
  }

  private sayLiveRefused(refusal: OpenRefusal, cmd: number | undefined): void {
    const { request, logger } = this.context
    logger.info('media stream refused', {
      tags: { deviceId: request.camera },
      meta: { stream: request.stream, command: 'goLive', ...refusal },
    })
    const command = 'goLive'
    this.say({ t: 'refused', stream: this.stream, command, ...refusal, ...numbered(cmd) })
  }

  private stopGoingLive(): void {
    this.goingLive?.cancelDeadline()
    this.goingLive?.abort.abort()
    this.goingLive = null
  }

  private openerDone(): void {
    this.openers -= 1
    if (this.openers === 0) for (const told of this.idle.splice(0)) told()
  }
}

/** The lane of a stream that outlives its live pictures: what they close is what they queued. */
const withoutClosing = (lane: StreamLane<LivePicture>): StreamLane<LivePicture> => ({
  get waitingPictures() {
    return lane.waitingPictures
  },
  get waitingBytes() {
    return lane.waitingBytes
  },
  get roomBytes() {
    return lane.roomBytes
  },
  pictures: (items) => lane.pictures(items),
  sound: (item) => lane.sound(item),
  dropSound: () => lane.dropSound(),
  still: (item) => lane.still(item),
  value: (item) => lane.value(item),
  dropPictures: (keep) => lane.dropPictures(keep),
  dropRest: () => lane.dropRest(),
  close: () => {
    lane.dropPictures(() => false)
    lane.dropRest()
  },
})
