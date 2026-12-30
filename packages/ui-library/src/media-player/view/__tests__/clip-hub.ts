/**
 * The hub with clips that providers keep, by the rules of the real one: `media-session/timeline-stream.ts`
 * and `media-clips/clip-player.ts`, `clip-places.ts` of the pipeline addon. Its provider is dialed once for
 * each `open`; it gives up after 45 s; two are open per connection, and a place that was given back while
 * the provider still worked is free when that is done. One that is refused with `codec-unasked` stays open
 * for 2 s: the same clip in the same quality on the same connection is not dialled again (`clip-viewer.ts`).
 */
import type { HubMessage, MediaFeature, PageMessage } from '@dominevo/types/media-protocol'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import type { ClipNews, ClipState } from '../clip-news'
import { ClipStreamModel } from './clip-stream-model'
import { HubModel } from './hub-model'
import { PlayingScreen } from './playing-screen'
import {
  type Command,
  FEATURES,
  NOON,
  RecordedStream,
  type RecordedRig,
  recordedRig,
} from './recorded-rig'
import { accepts, delivers, flush, type Open, type RigOptions } from './view-rig'

export const CLIP_OPENING_MAX_MS = 45_000
export const PLACES = 2
export const UNASKED_KEPT_MS = 2_000
/** `CLIP_BROKER_PACED_RATES`: those of a clip whose provider names none. */
export const RATES = [0.25, 0.5, 1, 1.5, 2, 4, 8] as const
export const CLIP_FEATURES: readonly MediaFeature[] = [...FEATURES, 'clips']
export const CLIP = { clipId: 'visit/7 of the door', provider: '@dominevo/addon-camera' } as const
/** What `RecordedStream` sends. */
export const CODEC = 'avc1.64000b'

type Refused = Extract<HubMessage, { t: 'refused' }>
type Info = Omit<Extract<HubMessage, { t: 'clipInfo' }>, 't' | 'stream'>

export interface ClipHubOptions {
  readonly way?: 'stream' | 'file'
  readonly durationMs?: number
  /** From one keyframe to the next, of a clip that is streamed. The page is never told. */
  readonly gopMs?: number
  /** The camera wakes, looks for the clip and sends its first bytes. */
  readonly openMs?: number
  readonly jumpMs?: number
  readonly refuses?: Refused['reason']
  /** Asks when it was never told of the codec. */
  readonly asksCodec?: boolean
  /** Of the clip, as its camera says it. */
  readonly codec?: string
  readonly hasSound?: boolean
  /** It says that it looks, and nothing more. */
  readonly isSilent?: boolean
  /** See `HubModelOptions`. */
  readonly answersPosition?: boolean
  /** Its camera is dialled again where a jump goes. */
  readonly startsAnywhere?: boolean
  readonly rates?: readonly number[]
  /** It does not say what a clip allows. */
  readonly isOlder?: boolean
}

/** What can wait until the clip is open. */
const KEPT: ReadonlySet<Command['t']> = new Set(['seek', 'pause', 'resume', 'setRate'])
const OF_STORED: ReadonlySet<Command['t']> = new Set([
  ...KEPT,
  ...(['scrubStart', 'scrubTo', 'scrubCommit', 'step'] as const),
])

interface Way {
  open(atMs: number, cmd: number | undefined): void
  cannot(command: Command): boolean
  hears(command: Command): void
  close(): void
}

/** One stream that starts in a clip. */
class ClipOfHub {
  way: Way | null = null
  private kept: readonly Command[] = []
  private isOpened = false
  private isClosed = false
  private saidInfo = ''
  private readonly timers: readonly ReturnType<typeof setTimeout>[]

  constructor(
    private readonly hub: ClipHub,
    readonly socket: FakeSocket,
    readonly open: Open,
    /** It was left a moment ago for this page, and is open still. */
    isLeft: boolean,
  ) {
    this.say({ t: 'state', stream: open.stream, state: 'loading' })
    if (hub.isSilent) {
      this.timers = []
      return
    }
    this.timers = [
      setTimeout(() => this.answered(), isLeft ? 0 : hub.openMs),
      setTimeout(() => this.refuses('source-unavailable'), CLIP_OPENING_MAX_MS),
    ]
  }

  hears(command: Command): void {
    if (this.isClosed) return
    if (command.t === 'close') return this.close()
    if (command.t === 'accept' || command.t === 'setAudio' || command.t === 'goLive') return
    const isKept = this.way === null && KEPT.has(command.t)
    const isDone = this.way !== null && OF_STORED.has(command.t) && !this.way.cannot(command)
    if (isKept) this.kept = [...this.kept.filter(({ t }) => t !== command.t), command]
    else if (isDone) this.way?.hears(command)
    else this.refusesCommand(command, 'command-unsupported')
  }

  refusesCommand(command: Command, reason: Refused['reason']): void {
    if (command.t === 'close' || command.t === 'ack' || command.t === 'hello') return
    const cmd = 'cmd' in command && command.cmd !== undefined ? { cmd: command.cmd } : {}
    const { stream } = this.open
    this.say({ t: 'refused', stream, command: command.t, reason, fallback: false, ...cmd })
  }

  knows(info: Partial<Info>): void {
    this.hub.info = { ...this.hub.info, ...info }
    const said = JSON.stringify(this.hub.info)
    if (!this.isOpened || said === this.saidInfo) return
    this.saidInfo = said
    this.say({ t: 'clipInfo', stream: this.open.stream, ...this.hub.info })
  }

  ends(reason: 'source-lost' | 'failed' | 'closed'): void {
    this.say({ t: 'ended', stream: this.open.stream, reason, fallback: false })
    this.close()
  }

  close(): void {
    this.isClosed = true
    clearTimeout(this.timers[1])
    this.way?.close()
    // Else the provider still works for it.
    if (this.way !== null) this.hub.isFree(this)
  }

  /** The provider has done its part. */
  private answered(): void {
    if (this.isClosed) return this.hub.isFree(this)
    const { hub, open, socket } = this
    const { yes, no } = open.accept
    if (hub.refusal !== null) return this.refuses(hub.refusal)
    const { codec } = hub
    if (hub.asksCodec && no.includes(codec)) return this.refuses('codec-unsupported', codec)
    if (hub.asksCodec && !yes.includes(codec)) {
      hub.leaves(this)
      return this.refuses('codec-unasked', codec)
    }
    if (open.start.kind !== 'clip') throw new Error('this is no clip')
    const opened = (): void => this.isShown()
    const pictures = new RecordedStream(socket, open.stream)
    const { durationMs, gopMs, jumpMs, answersPosition } = hub
    if (hub.way === 'stream') {
      const { startsAnywhere, rates } = hub
      const facts = { durationMs, gopMs, jumpMs, answersPosition, startsAnywhere }
      const dials = (): boolean => hub.dialsAgain()
      const fastest = Math.max(...rates)
      this.way = new ClipStreamModel(pictures, { ...facts, fastest, dials }, opened)
    } else {
      const file = { from: 0, to: durationMs, readMs: hub.readMs, answersPosition }
      this.way = new HubModel(file).fileOf(open, socket, opened)
    }
    const { kept } = this
    this.kept = []
    const seek = kept.find((one) => one.t === 'seek')
    this.way.open(seek?.atMs ?? open.start.offsetMs, seek?.cmd)
    for (const command of kept) if (command !== seek) this.way.hears(command)
  }

  private isShown(): void {
    if (this.isOpened) return
    this.isOpened = true
    clearTimeout(this.timers[1])
    accepts(this.open, this.socket, { recorded: true, served: null, ...this.hub.opened })
    this.knows(this.hub.way === 'file' ? { durationMs: this.hub.durationMs } : {})
  }

  private refuses(reason: Refused['reason'], codec?: string): void {
    const { stream } = this.open
    const about = codec === undefined ? {} : { codec }
    this.say({ t: 'refused', stream, command: 'open', reason, fallback: false, ...about })
    this.close()
    this.hub.isFree(this)
  }

  private say(message: HubMessage): void {
    if (!this.isClosed) this.socket.say(message)
  }
}

export class ClipHub {
  readonly way: 'stream' | 'file'
  readonly durationMs: number
  readonly gopMs: number
  readonly jumpMs: number
  readonly asksCodec: boolean
  readonly codec: string
  readonly isSilent: boolean
  readonly answersPosition: boolean
  /** To read a position in a file, which is here already. */
  readMs = 5
  openMs: number
  refusal: Refused['reason'] | null
  readonly opened: Partial<Extract<HubMessage, { t: 'opened' }>>
  readonly startsAnywhere: boolean
  readonly rates: readonly number[]
  info: Info
  /** Somebody else has the camera. */
  isBusy = false
  /** The camera cannot be opened, and a view tries again. */
  refusesCamera: Refused['reason'] | null = null
  /** The judge of rights. */
  mayWatch = true
  /** Each one went to the camera. */
  dials = 0
  private clips: readonly ClipOfHub[] = []
  private left: { readonly clip: ClipOfHub; readonly at: number } | null = null

  constructor(options: ClipHubOptions = {}) {
    const { way = 'stream', durationMs = 20_000, openMs = 0, jumpMs = 100 } = options
    this.way = way
    this.gopMs = options.gopMs ?? 1_000
    ;[this.durationMs, this.openMs, this.jumpMs] = [durationMs, openMs, jumpMs]
    this.asksCodec = options.asksCodec === true
    this.codec = options.codec ?? CODEC
    this.isSilent = options.isSilent === true
    this.answersPosition = options.answersPosition !== false
    this.opened = { audio: options.hasSound === true }
    this.refusal = options.refuses ?? null
    this.startsAnywhere = options.startsAnywhere === true
    this.rates = options.rates ?? RATES
    const isFile = way === 'file'
    const allows = { seekBack: isFile || this.startsAnywhere, drag: isFile, rates: this.rates }
    this.info = {
      ...{ durationMs: null, audio: true, audioReason: null, incomplete: null },
      ...(options.isOlder === true ? {} : allows),
    }
  }

  /** Places that are taken. */
  get held(): number {
    return this.clips.length
  }

  get newest(): ClipOfHub {
    const clip = this.clips.at(-1)
    if (clip === undefined) throw new Error('no clip is open')
    return clip
  }

  isFree(clip: ClipOfHub): void {
    this.clips = this.clips.filter((one) => one !== clip)
  }

  /** For another position. @returns `false`: somebody else has the camera. */
  dialsAgain(): boolean {
    this.dials += 1
    return !this.isBusy
  }

  leaves(clip: ClipOfHub): void {
    this.left = { clip, at: performance.now() }
  }

  private takesUp(open: Open, socket: FakeSocket): boolean {
    const { left } = this
    this.left = null
    if (left === null || performance.now() - left.at >= UNASKED_KEPT_MS) return false
    const { clip } = left
    const [first, second] = [clip.open.start, open.start]
    if (first.kind !== 'clip' || second.kind !== 'clip' || clip.socket !== socket) return false
    const isClip = first.clipId === second.clipId && first.provider === second.provider
    return isClip && clip.open.camera === open.camera && clip.open.profile === open.profile
  }

  readonly opens = (open: Open, socket: FakeSocket): void => {
    const { start, stream } = open
    const { refusesCamera: reason } = this
    if (start.kind !== 'clip' && reason !== null) {
      const refused = { command: 'open', reason, fallback: false } as const
      return socket.say({ t: 'refused', stream, ...refused })
    }
    if (start.kind === 'live') {
      accepts(open, socket, { recorded: true, talk: open.talk, ...this.opened })
      return delivers(socket, stream)
    }
    if (start.kind === 'recorded') {
      accepts(open, socket, { recorded: true, ...this.opened })
      return new RecordedStream(socket, stream).plays(start.atMs)
    }
    if (this.clips.filter((one) => one.socket === socket).length >= PLACES) {
      const refused = { command: 'open', reason: 'busy', fallback: false } as const
      return socket.say({ t: 'refused', stream, ...refused })
    }
    const isLeft = this.takesUp(open, socket)
    if (!isLeft) this.dials += 1
    this.clips = [...this.clips, new ClipOfHub(this, socket, open, isLeft)]
  }

  readonly hears = (message: PageMessage, socket: FakeSocket): void => {
    if (message.t === 'bye') {
      for (const one of this.clips) if (one.socket === socket) one.close()
      return
    }
    if (!('stream' in message) || message.t === 'open' || message.t === 'ack') return
    const clip = this.clips.find(
      (one) => one.socket === socket && one.open.stream === message.stream,
    )
    if (clip === undefined) return
    if (OF_STORED.has(message.t) && !this.mayWatch) {
      clip.refusesCommand(message, 'not-found')
      return clip.ends('closed')
    }
    clip.hears(message)
  }
}

export interface ClipRig extends RecordedRig {
  readonly clips: ClipHub
  readonly clipNews: () => readonly ClipNews[]
  readonly of: <K extends ClipNews['kind']>(kind: K) => readonly Extract<ClipNews, { kind: K }>[]
  readonly clipStates: () => readonly ClipState[]
  readonly plays: (ms: number) => Promise<void>
  /** Of the newest picture that was told. */
  readonly offset: () => number | null
  /** The `open`s that name a clip. */
  readonly clipOpens: () => readonly Open[]
}

export interface ClipRigOptions extends RigOptions {
  readonly hub?: ClipHubOptions
  /** Given: `onOpen` and `onCommand` have to reach it. */
  readonly clips?: ClipHub
}

export function clipRig({
  hub,
  clips = new ClipHub(hub),
  ...options
}: ClipRigOptions = {}): ClipRig {
  const made = recordedRig({
    features: () => CLIP_FEATURES,
    onOpen: clips.opens,
    onCommand: clips.hears,
    ...options,
  })
  const screen = new PlayingScreen(made.screen, flush)
  const clipNews = (): readonly ClipNews[] => made.events.clip.mock.calls.map(([one]) => one)
  const of: ClipRig['of'] = (kind) =>
    clipNews().filter((one): one is Extract<ClipNews, { kind: typeof kind }> => one.kind === kind)
  return {
    ...made,
    clips,
    clipNews,
    of,
    clipStates: () => of('state').map(({ state }) => state),
    plays: async (ms) => {
      await flush()
      await screen.run(ms)
    },
    offset: () => of('position').at(-1)?.offsetMs ?? null,
    clipOpens: () => made.opens().filter(({ start }) => start.kind === 'clip'),
  }
}

/** A view that plays a clip. */
export async function clipView(options: ClipRigOptions = {}): Promise<ClipRig> {
  const view = clipRig({ start: { kind: 'clip', ...CLIP }, ...options })
  view.session.start()
  await view.plays(1_000)
  return view
}

export { flush, NOON }
