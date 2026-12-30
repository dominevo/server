/**
 * The hub with clips that providers keep, by the rules of the real one: `media-session/timeline-stream.ts`
 * and `media-clips/clip-player.ts`, `clip-places.ts` of the pipeline addon. Its provider is dialed once for
 * each `open`; it gives up after 45 s; two are open per connection, and a place that was given back while
 * the provider still worked is free when that is done.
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
export const CLIP_FEATURES: readonly MediaFeature[] = [...FEATURES, 'clips']
export const CLIP = { clipId: 'visit/7 of the door', provider: '@dominevo/addon-camera' } as const
/** What `RecordedStream` sends. */
export const CODEC = 'avc1.64000b'

type Refused = Extract<HubMessage, { t: 'refused' }>
type Info = Omit<Extract<HubMessage, { t: 'clipInfo' }>, 't' | 'stream'>

export interface ClipHubOptions {
  readonly way?: 'stream' | 'file'
  readonly durationMs?: number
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
  ) {
    this.say({ t: 'state', stream: open.stream, state: 'loading' })
    if (hub.isSilent) {
      this.timers = []
      return
    }
    this.timers = [
      setTimeout(() => this.answered(), hub.openMs),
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
    if (hub.asksCodec && !yes.includes(codec)) return this.refuses('codec-unasked', codec)
    if (open.start.kind !== 'clip') throw new Error('this is no clip')
    const opened = (): void => this.isShown()
    const pictures = new RecordedStream(socket, open.stream)
    const { durationMs, jumpMs, answersPosition } = hub
    if (hub.way === 'stream') {
      this.way = new ClipStreamModel(pictures, { durationMs, jumpMs, answersPosition }, opened)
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
  info: Info = { durationMs: null, audio: true, audioReason: null, incomplete: null }
  /** The camera cannot be opened, and a view tries again. */
  refusesCamera: Refused['reason'] | null = null
  /** The judge of rights. */
  mayWatch = true
  /** Each one went to the camera. */
  dials = 0
  private clips: readonly ClipOfHub[] = []

  constructor(options: ClipHubOptions = {}) {
    const { way = 'stream', durationMs = 20_000, openMs = 0, jumpMs = 100 } = options
    this.way = way
    ;[this.durationMs, this.openMs, this.jumpMs] = [durationMs, openMs, jumpMs]
    this.asksCodec = options.asksCodec === true
    this.codec = options.codec ?? CODEC
    this.isSilent = options.isSilent === true
    this.answersPosition = options.answersPosition !== false
    this.opened = { audio: options.hasSound === true }
    this.refusal = options.refuses ?? null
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

  readonly opens = (open: Open, socket: FakeSocket): void => {
    const { start, stream } = open
    const { refusesCamera: reason } = this
    if (start.kind !== 'clip' && reason !== null) {
      const refused = { command: 'open', reason, fallback: false } as const
      return socket.say({ t: 'refused', stream, ...refused })
    }
    if (start.kind === 'live') {
      accepts(open, socket, { recorded: true, talk: open.talk })
      return delivers(socket, stream)
    }
    if (start.kind === 'recorded') {
      accepts(open, socket, { recorded: true })
      return new RecordedStream(socket, stream).plays(start.atMs)
    }
    if (this.clips.filter((one) => one.socket === socket).length >= PLACES) {
      const refused = { command: 'open', reason: 'busy', fallback: false } as const
      return socket.say({ t: 'refused', stream, ...refused })
    }
    this.dials += 1
    this.clips = [...this.clips, new ClipOfHub(this, socket, open)]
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
}

export function clipRig({ hub, ...options }: ClipRigOptions = {}): ClipRig {
  const clips = new ClipHub(hub)
  const made = recordedRig({
    features: () => CLIP_FEATURES,
    ...options,
    onOpen: clips.opens,
    onCommand: clips.hears,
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
