/**
 * A view that talks, against a hub that keeps the rules of the real one: `media-session/stream-talks.ts`,
 * `talk/talk-sessions.ts` and `talk/talk-handler.ts` of the pipeline addon. One login has one session for
 * a camera; one stream is its voice; it ends with the stream, after 5 s without a voice, and 30 s after
 * its last request; the camera lets go of its speaker a moment after the end, and is busy until then.
 */
import type { HubMessage, MediaFeature, PageMessage } from '@dominevo/types/media-protocol'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { PlayingScreen } from '../../view/__tests__/playing-screen'
import {
  accepts,
  delivers,
  flush,
  type Rig,
  rig,
  type RigOptions,
} from '../../view/__tests__/view-rig'
import type { MicrophoneEvents, MicrophoneTrouble, OpenMicrophone } from '../microphone'
import type { AskForTalkSession, TalkSessionAnswer } from '../talk-request'
import type { TalkNews } from '../talk-news'

type Ended = Extract<HubMessage, { t: 'talk.ended' }>['reason']
type Timer = ReturnType<typeof setTimeout>

const IDLE_MS = 5_000
const RENEW_WITHIN_MS = 30_000
export const RATE = 48_000
const BLOCK_MS = 10

interface Session {
  readonly sid: string
  voice: { readonly socket: FakeSocket; readonly stream: number } | null
  idle: Timer
  renew: Timer | null
}

export interface TalkTimes {
  microphoneMs: number
  requestMs: number
  startMs: number
  /** From the end of a talk until the speaker is free. */
  letsGoMs: number
}

const no = (status: number | null, reason: string | null): TalkSessionAnswer => ({
  ok: false,
  status,
  reason,
  retryAfterS: status === 409 ? 600 : null,
})

/** The talk plane and the streams, for one login and one camera. */
export class TalkHub {
  readonly requests: (string | null)[] = []
  /** The next answers, in place of the real ones. */
  readonly answers: TalkSessionAnswer[] = []
  session: Session | null = null
  isSpeakerHeld = false
  isTakenByOther = false
  /** In place of `talk.started`. */
  refuses: Extract<HubMessage, { t: 'talk.refused' }>['reason'] | null = null
  isSilent = false
  confirms = true
  private count = 0

  constructor(private readonly times: TalkTimes) {}

  readonly ask: AskForTalkSession = ({ sid }) => {
    this.requests.push(sid)
    return new Promise((resolve) => {
      setTimeout(() => resolve(this.answers.shift() ?? this.opens(sid)), this.times.requestMs)
    })
  }

  private opens(sid: string | null): TalkSessionAnswer {
    const { session } = this
    if (session !== null && (sid === null || sid === session.sid)) {
      if (session.voice !== null) this.renews(session)
      return { ok: true, sid: session.sid }
    }
    if (sid !== null) return no(410, 'session-gone')
    if (this.isSpeakerHeld || this.isTakenByOther) return no(409, 'busy')
    this.isSpeakerHeld = true
    this.count += 1
    const made = `sid-${String(this.count)}`
    this.session = { sid: made, voice: null, idle: this.idles(), renew: null }
    return { ok: true, sid: made }
  }

  command(message: PageMessage, socket: FakeSocket): void {
    if (message.t === 'talk.start') {
      const { stream, talkSid } = message
      setTimeout(() => this.starts(socket, stream, talkSid), this.times.startMs)
    }
    // In order: what was sent after `talk.start` is read after it.
    if (message.t === 'talk.stop') {
      const { stream } = message
      setTimeout(() => {
        if (this.session?.voice?.stream === stream) this.ends('stopped')
      }, this.times.startMs)
    }
    if (message.t === 'close' && this.session?.voice?.stream === message.stream) this.ends(null)
  }

  private starts(socket: FakeSocket, stream: number, talkSid: string): void {
    if (this.isSilent || socket.said('close').some((closed) => closed.stream === stream)) return
    const { session } = this
    const refuse = (reason: NonNullable<TalkHub['refuses']>): void =>
      socket.say({ t: 'talk.refused', stream, reason })
    if (this.refuses !== null) return refuse(this.refuses)
    if (session?.sid !== talkSid) return refuse('session-gone')
    if (session.voice !== null) return refuse('busy')
    session.voice = { socket, stream }
    this.renews(session)
    socket.onVoice = ({ header: { seq } }) => {
      if (this.session?.voice?.socket !== socket) return
      clearTimeout(this.session.idle)
      this.session.idle = this.idles()
      if (this.confirms) socket.say({ t: 'talk.ack', stream, seq })
    }
    socket.say({ t: 'talk.started', stream })
  }

  /** @param reason `null`: there is nobody to tell. */
  ends(reason: Ended | null): void {
    const { session } = this
    if (session === null) return
    this.session = null
    clearTimeout(session.idle)
    if (session.renew !== null) clearTimeout(session.renew)
    setTimeout(() => {
      this.isSpeakerHeld = false
    }, this.times.letsGoMs)
    if (session.voice === null || reason === null) return
    const { socket, stream } = session.voice
    socket.say({ t: 'talk.ended', stream, reason })
  }

  private idles(): Timer {
    return setTimeout(() => this.ends('silence'), IDLE_MS)
  }

  private renews(session: Session): void {
    if (session.renew !== null) clearTimeout(session.renew)
    session.renew = setTimeout(() => this.ends('session-gone'), RENEW_WITHIN_MS)
  }
}

/** One that hums as long as it is open. */
export class FakeMicrophone {
  opened = 0
  closed = 0
  trouble: MicrophoneTrouble | null = null
  isMute = false
  private events: MicrophoneEvents | null = null
  private timers: Timer[] = []

  constructor(private readonly times: TalkTimes) {}

  readonly open: OpenMicrophone = (events) => {
    this.opened += 1
    this.events = events
    let isOpen = true
    this.timers.push(
      setTimeout(() => {
        if (this.trouble !== null) return events.failed(this.trouble, 'TheWordOfTheBrowser')
        events.opened()
        this.timers.push(setInterval(() => this.isMute || this.hums(BLOCK_MS), BLOCK_MS))
      }, this.times.microphoneMs),
    )
    return {
      close: () => {
        if (isOpen) this.closed += 1
        isOpen = false
        this.events = null
        for (const timer of this.timers) clearTimeout(timer)
        this.timers = []
      },
    }
  }

  hums(ms: number): void {
    const samples = new Float32Array((RATE * ms) / 1_000).fill(0.1)
    this.events?.samples(samples, RATE)
  }

  breaks(): void {
    this.events?.failed('microphone-failed', null)
  }

  get isOpen(): boolean {
    return this.opened > this.closed
  }
}

export interface TalkRig {
  readonly view: Rig
  readonly hub: TalkHub
  readonly microphone: FakeMicrophone
  readonly times: TalkTimes
  readonly news: () => readonly TalkNews[]
  readonly last: () => TalkNews | undefined
}

const FEATURES: readonly MediaFeature[] = ['auto', 'sound', 'recorded', 'talk']

export function talkRig(options: RigOptions & { readonly canTalk?: boolean } = {}): TalkRig {
  const times: TalkTimes = { microphoneMs: 100, requestMs: 50, startMs: 20, letsGoMs: 0 }
  const hub = new TalkHub(times)
  const microphone = new FakeMicrophone(times)
  const { canTalk = true } = options
  const view = rig({
    features: () => FEATURES,
    onOpen: (open, socket) => {
      accepts(open, socket, { talk: open.talk && canTalk, recorded: true })
      delivers(socket, open.stream)
    },
    talk: { askForSession: hub.ask, openMicrophone: microphone.open },
    ...options,
    onCommand: (message, socket) => {
      hub.command(message, socket)
      options.onCommand?.(message, socket)
    },
  })
  const news = (): readonly TalkNews[] => view.events.talk.mock.calls.map(([said]) => said)
  return { view, hub, microphone, times, news, last: () => news().at(-1) }
}

/** The pictures of the camera go on meanwhile: a view whose picture stands takes another stream. */
export async function goes({ view }: TalkRig, ms: number): Promise<void> {
  const screen = new PlayingScreen(view.screen, flush)
  const socket = view.hub.last()
  const { stream = 1 } = view.opens().at(-1) ?? {}
  const from = pictures.get(view) ?? 120
  for (let at = 0; at < ms; at += 40) {
    socket.picture(stream, from + at)
    await screen.run(Math.min(40, ms - at))
  }
  pictures.set(view, from + ms)
}
const pictures = new WeakMap<Rig, number>()

export async function shown(talk: TalkRig): Promise<TalkRig> {
  talk.view.session.start()
  await talk.view.drawn()
  return talk
}

/** Presses, and waits until it talks. */
export async function talking(talk: TalkRig): Promise<TalkRig> {
  await shown(talk)
  talk.view.session.talk.start()
  await goes(talk, 1_000)
  return talk
}
