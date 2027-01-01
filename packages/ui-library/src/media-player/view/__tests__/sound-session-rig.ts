/** A session without pictures against a hub that is a script and a browser without a decoder. */
import type { MediaFeature, PageMessage } from '@dominevo/types/media-protocol'
import { type Mock, vi } from 'vitest'
import { HubLink } from '../../connection'
import { type FakeHub, type FakeSocket, fakeHub } from '../../connection/__tests__/fake-hub'
import { fakeScreen } from '../../sink/__tests__/fake-media'
import { type FakeSpeaker, fakeSpeaker } from '../../sink/__tests__/fake-speaker'
import { FakeMicrophone, TalkHub, type TalkTimes } from '../../talk/__tests__/talk-rig'
import { SoundSession, type SoundSessionEvents, type SoundSessionInput } from '../sound-session'
import { flush, HUB, type Open, served } from './view-rig'

export const FRAME_MS = 64
const STEP_MS = 16
const FEATURES: readonly MediaFeature[] = [
  'auto',
  'sound',
  'recorded',
  'talk',
  'sound-only',
  'sound-clock',
]

export interface SoundRigOptions {
  readonly features?: readonly MediaFeature[]
  readonly isMuted?: boolean
  readonly hasSound?: boolean
  readonly canTalk?: boolean
  readonly noMediaSource?: boolean
  readonly quality?: SoundSessionInput['quality']
  /** In place of the answer of a camera that is there. */
  readonly onOpen?: (open: Open, socket: FakeSocket) => boolean
}

export interface SoundRig {
  readonly hub: FakeHub
  readonly link: HubLink
  readonly talkHub: TalkHub
  readonly microphone: FakeMicrophone
  readonly speaker: FakeSpeaker
  readonly session: SoundSession
  readonly events: { readonly [Name in keyof SoundSessionEvents]: Mock<SoundSessionEvents[Name]> }
  readonly opens: () => readonly Open[]
  /** The camera is heard, its sound arrives where it was asked for, and the element plays. */
  readonly goesOn: (ms: number, speakerPlays?: boolean) => Promise<void>
  readonly states: () => readonly string[]
  readonly sounding: () => readonly boolean[]
  /** The camera hears nothing, or the line carries nothing. */
  isQuiet: boolean
  /** The hub does not answer an `open` until `answersHeld`. */
  holdsBack: boolean
  readonly answersHeld: () => void
  /** Sockets that answer no ping and carry nothing, and stay open. */
  readonly deaf: Set<FakeSocket>
}

export function soundRig(options: SoundRigOptions = {}): SoundRig {
  const { features = FEATURES, hasSound = true, canTalk = true } = options
  const times: TalkTimes = { microphoneMs: 100, requestMs: 50, startMs: 20, ackMs: 0, letsGoMs: 0 }
  const talkHub = new TalkHub(times)
  const microphone = new FakeMicrophone(times)
  const speaker = fakeSpeaker()
  /** Streams the sound is sent on. */
  const sent = new Map<FakeSocket, Set<number>>()
  const turns = (socket: FakeSocket, stream: number, on: boolean): void => {
    const streams = sent.get(socket) ?? new Set<number>()
    sent.set(socket, streams)
    if (streams.has(stream) === on) return
    if (on) streams.add(stream)
    else streams.delete(stream)
    socket.say({ t: 'audio', stream, on, reason: on ? null : 'not-asked' })
    if (on) socket.soundConfig(stream)
  }
  const hub = fakeHub((message: PageMessage, socket) => {
    if (deaf.has(socket)) return
    if (message.t === 'hello') {
      socket.say({ t: 'welcome', limits: { streams: 8 }, features: [...features] })
    }
    if (message.t === 'ping') socket.say({ t: 'pong', id: message.id })
    if (message.t === 'setAudio') turns(socket, message.stream, message.on)
    if (message.t === 'close') sent.get(socket)?.delete(message.stream)
    if (message.t !== 'open') return talkHub.command(message, socket)
    if (options.onOpen?.(message, socket) === true) return
    const { stream } = message
    const answers = (): void => {
      socket.say(served(stream, { served: null, audio: hasSound, talk: message.talk && canTalk }))
      socket.say({ t: 'run', stream, run: 1, source: 'live', atMs: 1_000, rate: 1, ptsBase: 0 })
      if (hasSound && message.audio) turns(socket, stream, true)
    }
    if (made.holdsBack) held.push(answers)
    else answers()
  })
  const held: (() => void)[] = []
  const deaf = new Set<FakeSocket>()
  const link = new HubLink(
    {
      mintTicket: async () => ({ ok: true, ticket: 't' }),
      dialerOf: () => hub.dial,
      random: () => 0,
    },
    HUB,
  )
  const { choice } = fakeScreen()
  const events = {
    state: vi.fn<SoundSessionEvents['state']>(),
    sounding: vi.fn<SoundSessionEvents['sounding']>(),
    sound: vi.fn<SoundSessionEvents['sound']>(),
    talk: vi.fn<SoundSessionEvents['talk']>(),
    trouble: vi.fn<SoundSessionEvents['trouble']>(),
  }
  const session = new SoundSession({
    link,
    camera: 615,
    mediaSource: options.noMediaSource === true ? null : choice,
    makeAudioElement: () => speaker.audio,
    talk: { askForSession: talkHub.ask, openMicrophone: microphone.open },
    events,
    random: () => 0,
    ...(options.isMuted === undefined ? {} : { isMuted: options.isMuted }),
    ...(options.quality === undefined ? {} : { quality: options.quality }),
  })
  /** The clock of the camera: it is heard whether anybody listens or not. */
  let heardMs = 0
  const made: SoundRig = {
    hub,
    link,
    talkHub,
    microphone,
    speaker,
    session,
    events,
    isQuiet: false,
    holdsBack: false,
    deaf,
    answersHeld: () => {
      for (const answers of held.splice(0)) answers()
    },
    opens: () => hub.sockets.flatMap((socket) => socket.said('open')),
    goesOn: async (ms, speakerPlays = true) => {
      for (let passed = 0; passed < ms; passed += STEP_MS) {
        const isDue = Math.floor(heardMs / FRAME_MS) !== Math.floor((heardMs - STEP_MS) / FRAME_MS)
        for (const [socket, streams] of sent) {
          const isDeaf = deaf.has(socket)
          if (!isDue || made.isQuiet || isDeaf || socket.closedWith !== null) continue
          for (const stream of streams) {
            socket.sound(stream, Math.floor(heardMs / FRAME_MS) * FRAME_MS)
          }
        }
        heardMs += STEP_MS
        await flush(STEP_MS)
        if (speakerPlays) speaker.passes(STEP_MS)
      }
    },
    states: () => events.state.mock.calls.map(([said]) => said.state),
    sounding: () => events.sounding.mock.calls.map(([said]) => said),
  }
  return made
}
