/** A whole view against a hub that is a script and a browser without a decoder. */
import type {
  HubMessage,
  MediaFeature,
  MediaQuality,
  MediaViewSize,
  PageMessage,
} from '@dominevo/types/media-protocol'
import { type Mock, vi } from 'vitest'
import { type FakeHub, type FakeSocket, fakeHub } from '../../connection/__tests__/fake-hub'
import { HubLink, type Ticket } from '../../connection'
import { type FakeScreen, fakeScreen } from '../../sink/__tests__/fake-media'
import { type FakeSpeaker, fakeSpeaker } from '../../sink/__tests__/fake-speaker'
import type { SoundContext } from '../../sink'
import { LiveSession } from '../live-session'
import type { LiveSessionEvents } from '../session-types'
import type { NextFrame } from '../finger-pace'
import type { ViewStart } from '../timeline-news'
import type { TalkOptions } from '../../talk'

export const HUB = 'https://hub.example'
export type Open = Extract<PageMessage, { t: 'open' }>
type Opened = Extract<HubMessage, { t: 'opened' }>

export const flush = async (ms = 0): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms))

/** Sound is seen to arrive late three times, a second apart: the page takes its line for weak. */
export const weak = async (
  link: HubLink,
  goesOn: (ms: number) => Promise<unknown> = flush,
): Promise<void> => {
  link.sound.weakSeen()
  await goesOn(1_000)
  link.sound.weakSeen()
  await goesOn(1_000)
  link.sound.weakSeen()
}

export interface RigOptions {
  readonly quality?: MediaQuality
  readonly streams?: number
  /** What the hub does with an `open`. By default the camera is there, as it is. */
  readonly onOpen?: (open: Open, socket: FakeSocket) => void
  /** A page has just connected. */
  readonly onHello?: (socket: FakeSocket) => void
  readonly mbps?: number
  readonly canPlay?: (mime: string) => boolean
  readonly noMediaSource?: boolean
  readonly mint?: () => Promise<Ticket>
  readonly dials?: boolean
  readonly answers?: () => boolean
  /** The hub is so far away. By default it answers at once, which hides what a race does. */
  readonly roundTripMs?: number
  /** `false`: the view opens itself, nobody asked. */
  readonly isAsked?: boolean
  /** What the hub names in its `welcome`. By default nothing: an older hub. */
  readonly features?: () => readonly MediaFeature[]
  /** Given: a view that opens with sound, or is unmuted later. */
  readonly isMuted?: boolean
  readonly speaker?: FakeSpeaker
  readonly makeSoundContext?: () => SoundContext | null
  readonly viewSize?: () => MediaViewSize | null
  readonly start?: ViewStart
  readonly talk?: TalkOptions
  readonly nextFrame?: NextFrame
  /** What the hub does with anything else on a stream. By default nothing. */
  readonly onCommand?: (message: PageMessage, socket: FakeSocket) => void
}

export const served = (stream: number, more: Partial<Opened> = {}): Opened => ({
  t: 'opened',
  stream,
  profiles: ['high', 'mid', 'low'],
  served: 'low',
  codecPath: 'as-is',
  reduced: null,
  audio: false,
  talk: false,
  recorded: false,
  ...more,
})

export function accepts(open: Open, socket: FakeSocket, more: Partial<Opened> = {}): void {
  const { stream, profile } = open
  const auto = { served: 'low', auto: { step: 'low', why: 'start' } } as const
  socket.say(served(stream, { ...(profile === 'auto' ? auto : { served: profile }), ...more }))
}

/** What follows `opened` when the camera delivers: a burst that has caught up. */
export function delivers(socket: FakeSocket, stream: number, from = 0): void {
  socket.say({ t: 'run', stream, run: 1, source: 'live', atMs: 1_000, rate: 1, ptsBase: from })
  socket.say({ t: 'state', stream, state: 'live' })
  socket.config(stream)
  socket.picture(stream, from, { keyframe: true })
  socket.picture(stream, from + 40, { burst: true })
  socket.picture(stream, from + 80)
}

export interface Rig {
  readonly hub: FakeHub
  readonly link: HubLink
  readonly screen: FakeScreen
  readonly events: { readonly [Name in keyof LiveSessionEvents]: Mock<LiveSessionEvents[Name]> }
  readonly session: LiveSession
  /** Another view on the same page. */
  readonly make: (camera?: number, on?: FakeScreen) => LiveSession
  readonly measureLink: Mock<() => Promise<number | undefined>>
  readonly opens: () => readonly Open[]
  readonly openStreams: () => readonly number[]
  readonly drawn: () => Promise<void>
}

export function rig(options: RigOptions = {}): Rig {
  const { quality = 'low', streams = 8, mbps, noMediaSource = false } = options
  const onOpen =
    options.onOpen ??
    ((open: Open, socket: FakeSocket): void => {
      accepts(open, socket)
      delivers(socket, open.stream)
    })
  const answer = (message: PageMessage, socket: FakeSocket): void => {
    if (options.answers?.() === false) return
    if (message.t === 'hello') {
      options.onHello?.(socket)
      const features = options.features?.()
      const welcome = { t: 'welcome', limits: { streams } } as const
      socket.say(features === undefined ? welcome : { ...welcome, features: [...features] })
    }
    if (message.t === 'ping') socket.say({ t: 'pong', id: message.id })
    if (message.t !== 'open') return options.onCommand?.(message, socket)
    if (message.profile === 'auto' && options.features?.().includes('auto') !== true) {
      throw new Error('this hub does not climb')
    }
    onOpen(message, socket)
  }
  const { roundTripMs } = options
  const hub: FakeHub = fakeHub((message, socket) => {
    if (roundTripMs === undefined) answer(message, socket)
    else setTimeout(() => answer(message, socket), roundTripMs)
  })
  const mintTicket = options.mint ?? (async (): Promise<Ticket> => ({ ok: true, ticket: 't' }))
  const link = new HubLink(
    {
      mintTicket,
      dialerOf: () => (options.dials === false ? null : hub.dial),
      random: () => 0,
    },
    HUB,
  )
  const screen: FakeScreen = fakeScreen(options.canPlay)
  const events = {
    state: vi.fn<LiveSessionEvents['state']>(),
    served: vi.fn<LiveSessionEvents['served']>(),
    drawn: vi.fn<LiveSessionEvents['drawn']>(),
    climbed: vi.fn<LiveSessionEvents['climbed']>(),
    sound: vi.fn<LiveSessionEvents['sound']>(),
    timeline: vi.fn<LiveSessionEvents['timeline']>(),
    clip: vi.fn<LiveSessionEvents['clip']>(),
    talk: vi.fn<LiveSessionEvents['talk']>(),
    trouble: vi.fn<LiveSessionEvents['trouble']>(),
    blanked: vi.fn<LiveSessionEvents['blanked']>(),
    denied: vi.fn<LiveSessionEvents['denied']>(),
    handOver: vi.fn<LiveSessionEvents['handOver']>(),
  }
  const measureLink = vi.fn(async () => mbps)
  const make = (camera = 615, on = screen): LiveSession =>
    new LiveSession({
      link,
      video: on.video,
      camera,
      quality,
      mediaSource: noMediaSource ? null : on.choice,
      measureLink,
      surfacePx: () => 1_179,
      viewSize: options.viewSize ?? ((): MediaViewSize => ({ width: 393, height: 221 })),
      events,
      random: () => 0,
      ...(options.isMuted === undefined ? {} : { isMuted: options.isMuted }),
      makeAudioElement: () => (options.speaker ?? fakeSpeaker()).audio,
      ...(options.makeSoundContext === undefined
        ? {}
        : { makeSoundContext: options.makeSoundContext }),
      ...(options.start === undefined ? {} : { start: options.start }),
      ...(options.talk === undefined ? {} : { talk: options.talk }),
      ...(options.nextFrame === undefined ? {} : { nextFrame: options.nextFrame }),
      ...(options.isAsked === undefined ? {} : { isAsked: options.isAsked }),
    })
  const session = make()
  const opens = (): readonly Open[] => hub.sockets.flatMap((socket) => socket.said('open'))
  /** Streams the hub was asked for and not told to close. */
  const openStreams = (): readonly number[] =>
    hub.sockets.flatMap((socket) => {
      const closed = socket.said('close').map(({ stream }) => stream)
      const over = socket.closedWith !== null || socket.said('bye').length > 0
      return over
        ? []
        : socket.said('open').flatMap(({ stream }) => (closed.includes(stream) ? [] : [stream]))
    })
  /** Lets the connection, the open and the first append happen, then draws. */
  const drawn = async (): Promise<void> => {
    await flush()
    screen.draw()
    await flush()
  }
  return {
    hub,
    link,
    screen,
    events,
    session,
    make,
    measureLink,
    opens,
    openStreams,
    drawn,
  }
}
