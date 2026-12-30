/**
 * A hub with recordings, as far as a page sees it: one stream, a `run` for each position, and the
 * pictures before the one that was asked for flagged `burst`. The footage has one picture every 40 ms.
 */
import type { HubMessage, MediaFeature, PageMessage } from '@dominevo/types/media-protocol'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import type { TimelineNews, TimelineState } from '../timeline-news'
import { accepts, delivers, flush, type Open, type Rig, rig, type RigOptions } from './view-rig'

export const NOON: number = Date.UTC(2027, 0, 1, 12)
export const PICTURE_MS = 40
export const FEATURES: readonly MediaFeature[] = ['auto', 'sound', 'recorded']

export type Command = Exclude<PageMessage, { t: 'open' }>
type Run = Extract<HubMessage, { t: 'run' }>

type HubState = Extract<HubMessage, { t: 'state' }>['state']

interface RunOptions extends Partial<Omit<Run, 't' | 'stream' | 'atMs'>> {
  /** The one that was asked for stands. */
  readonly isStill?: boolean
  /** Pictures that play from there on. */
  readonly follow?: number
  /** Pictures before it, for the decoder. */
  readonly burst?: number
  /** Told between the run and its pictures. */
  readonly state?: HubState
}

/** One stream of the hub, from the hub's side. */
export class RecordedStream {
  /** Of the newest run. */
  number = 0
  private nextMs = 0
  private saidState: HubState | null = null

  constructor(
    readonly socket: FakeSocket,
    readonly stream: number,
  ) {}

  /** A run whose picture at `atMs` was asked for, behind a keyframe and what the decoder needs. */
  plays(atMs: number, options: RunOptions = {}): void {
    const { isStill = false, follow = 3, burst = 3, rate = 1, source = 'recorded', cmd } = options
    this.number = options.run ?? this.number + 1
    this.nextMs = 0
    const { socket, stream, number } = this
    const from = atMs - burst * PICTURE_MS
    const numbered = cmd === undefined ? {} : { cmd }
    const run = { t: 'run', stream, run: number, source, atMs: from, rate, ptsBase: 0 } as const
    socket.say({ ...run, ...numbered })
    if (options.state !== undefined) this.say({ t: 'state', stream, state: options.state })
    if (source === 'live') this.saidState = null
    socket.config(stream, 'avc1.64000b', 1, number)
    for (let left = burst; left > 0; left -= 1) this.picture({ burst: true }, rate)
    this.picture(isStill ? { still: true } : {}, rate)
    if (!isStill) this.follows(follow, rate)
  }

  follows(pictures: number, rate = 1): void {
    for (let left = pictures; left > 0; left -= 1) this.picture({}, rate)
  }

  /** The next picture of the run there is, standing. */
  stands(): void {
    this.picture({ still: true })
  }

  /** A state is told once, and once more after a live run, which has its own. */
  say(message: HubMessage): void {
    if (message.t === 'state') {
      if (message.state === this.saidState) return
      this.saidState = message.state
    }
    this.socket.say(message)
  }

  private picture(flags: { readonly burst?: boolean; readonly still?: boolean }, rate = 1): void {
    const keyframe = this.nextMs === 0
    this.socket.picture(
      this.stream,
      Math.round(this.nextMs),
      { ...flags, keyframe },
      8,
      this.number,
    )
    this.nextMs += PICTURE_MS / rate
  }
}

export interface RecordedRig extends Rig {
  /** Everything the page sent on its streams but the `open`, without the acknowledgements. */
  readonly commands: () => readonly Command[]
  readonly last: <T extends Command['t']>(t: T) => Extract<Command, { t: T }>
  readonly hubStream: () => RecordedStream
  readonly news: () => readonly TimelineNews[]
  readonly told: <K extends TimelineNews['kind']>(
    kind: K,
  ) => readonly Extract<TimelineNews, { kind: K }>[]
  readonly states: () => readonly TimelineState[]
  /** Lets the messages arrive, and draws where the playhead is. */
  readonly shows: () => Promise<void>
  /** The moment of the picture that was drawn last. */
  readonly shown: () => number | null
  /** Runs the frame the finger waits for. */
  readonly frame: () => void
}

const NOT_COMMANDS: ReadonlySet<string> = new Set(['hello', 'ping', 'ack', 'open', 'pong'])

/** @param options.onOpen by default the hub plays from where the view starts. */
export function recordedRig(options: RigOptions = {}): RecordedRig {
  let latest: RecordedStream | null = null
  let frames: readonly (() => void)[] = []
  const onOpen = (open: Open, socket: FakeSocket): void => {
    latest = new RecordedStream(socket, open.stream)
    if (options.onOpen !== undefined) return options.onOpen(open, socket)
    accepts(open, socket, { recorded: true })
    if (open.start.kind === 'recorded') latest.plays(open.start.atMs)
    else {
      delivers(socket, open.stream)
      latest.number = 1
    }
  }
  const made = rig({
    features: () => FEATURES,
    nextFrame: (run) => {
      frames = [...frames, run]
      return () => void (frames = frames.filter((one) => one !== run))
    },
    ...options,
    onOpen,
  })
  const commands = (): readonly Command[] =>
    made.hub.sockets.flatMap(({ heard }) =>
      heard.filter((one): one is Command => !NOT_COMMANDS.has(one.t)),
    )
  const news = (): readonly TimelineNews[] => made.events.timeline.mock.calls.map(([one]) => one)
  const told: RecordedRig['told'] = (kind) =>
    news().filter((one): one is Extract<TimelineNews, { kind: typeof kind }> => one.kind === kind)
  return {
    ...made,
    commands,
    last: <T extends Command['t']>(t: T) => {
      const found = commands().findLast((one): one is Extract<Command, { t: T }> => one.t === t)
      if (found === undefined) throw new Error(`the page never sent ${t}`)
      return found
    },
    hubStream: () => {
      if (latest === null) throw new Error('nothing was opened')
      return latest
    },
    news,
    told,
    states: () => told('state').map(({ state }) => state),
    shows: async () => {
      await flush()
      made.screen.draw()
      await flush()
    },
    shown: () => made.session.shownCapturedAtMs,
    frame: () => {
      const waiting = frames
      frames = []
      for (const run of waiting) run()
    },
  }
}

/** A view that shows the live picture. */
export async function liveView(options: RigOptions = {}): Promise<RecordedRig> {
  const view = recordedRig(options)
  view.session.start()
  await view.shows()
  return view
}

/** A view that plays a recording from noon. */
export async function recordedView(options: RigOptions = {}): Promise<RecordedRig> {
  const view = recordedRig({ start: { kind: 'recorded', atMs: NOON }, ...options })
  view.session.start()
  await view.shows()
  return view
}
