/**
 * The sound of a view on the page's connection for sound: a hub that is a script, the real link, the
 * real sound of a view and its sink, and a speaker that plays by the clock of the test. The stream
 * with the pictures is the test itself: it sends its sound whenever it is asked to.
 */
import type {
  AudioConfig,
  MediaFeature,
  MediaQuality,
  PageMessage,
} from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type ConnectionPurpose,
  type DialCarrier,
  HubLink,
  mediaSocketUrl,
  SOUND_AGAIN_MS,
  SOUND_DIALS_MAX,
  SOUND_IDLE_CLOSE_MS,
  SOUND_LIVELY_MS,
} from '../../connection'
import { AAC_16K, type FakeSocket, fakeHub } from '../../connection/__tests__/fake-hub'
import { ALIVE_ANSWER_MS } from '../../connection/alive'
import { PONG_MAX_MS } from '../../connection/media-connection'
import type { PictureMoment, PicturePart } from '../../sink'
import { fakeScreen } from '../../sink/__tests__/fake-media'
import { fakeSpeaker } from '../../sink/__tests__/fake-speaker'
import {
  SOUND_CHECK_EVERY_MS,
  SOUND_GAIN_WITHIN_MS,
  SOUND_MATCH_MAX_MS,
  SOUND_SETTLES_MS,
  SOUND_STALL_MS,
  SoundApart,
} from '../sound-apart'
import type { SoundNews } from '../sound-news'
import { SIGN_OF_LIFE_MS } from '../sign-of-life'
import { ViewSound } from '../view-sound'
import type { LiveClock } from '../view-stream'
import { flush, HUB, type Open, served, weak } from './view-rig'

const OTHER = 'https://other.example'

const FRAME_MS = 64
const STEP_MS = 16
const FEATURES: readonly MediaFeature[] = ['sound', 'talk', 'sound-only', 'sound-clock']
/** The run of the pictures: its time 500 was taken at this moment. */
const PICTURES = { atMs: 10_000, ptsBase: 500 }
/** The camera is heard from that moment on, frame after frame. */
const heardAtOf = (index: number): number => PICTURES.atMs + index * FRAME_MS
/** Where the hub places that frame on the run of the pictures. */
const placeOf = (index: number): number => PICTURES.ptsBase + index * FRAME_MS
const marked = (index: number, salt = 0): Uint8Array =>
  Uint8Array.of(index >> 8, index & 0xff, salt)

interface Given {
  readonly part: PicturePart
  readonly timeMs: number
  readonly mark: number
}

interface State {
  /** What is on the screen; a test moves it. */
  picture: PictureMoment | null
  moves: boolean
  /** The stream with the pictures places its sound so much later: the hub moved its clock. */
  stepMs: number
  isTalking: boolean
  /** Pictures of the camera arrive. */
  picturesArrive: boolean
  /** The connection for sound brings nothing. */
  soundStalls: boolean
  /** These answer no ping and carry nothing, and stay open. */
  readonly deaf: Set<FakeSocket>
  /** These streams without pictures are sent no more sound; their connection answers. */
  readonly mute: Set<FakeSocket>
  /** The stream of the camera that is shown. */
  profile: MediaQuality
  clocks: readonly LiveClock[]
  /** Times the stream with the pictures was asked for its sound, or told to stop. */
  readonly asks: boolean[]
}

interface RigOptions {
  readonly features?: readonly MediaFeature[]
  /** The hub lets the page have one connection, and no second one. */
  readonly refusesSecond?: boolean
  /** These dials, counted from 1, find no hub. */
  readonly failsDials?: readonly number[]
  /** The hub says where it places sound on the run of the pictures. */
  readonly hubClock?: boolean
  /** The stream without pictures names its run so far from the truth. */
  readonly clockOffMs?: number
  /** It encodes the sound anew: no frame is the same on both connections. */
  readonly otherEncoding?: boolean
  readonly canTalk?: boolean
}

function rig(options: RigOptions = {}) {
  const { features = FEATURES, clockOffMs = 0, otherEncoding = false, canTalk = true } = options
  /** Streams without pictures that are sent sound, and since when on the clock of the hub. */
  const listening = new Map<FakeSocket, { readonly stream: number; readonly zeroMs: number }>()
  let wallMs = PICTURES.atMs
  const hub = fakeHub((message: PageMessage, socket) => {
    if (made.deaf.has(socket)) return
    if (message.t === 'hello') {
      socket.say({ t: 'welcome', limits: { streams: 8 }, features: [...features] })
    }
    if (message.t === 'ping') socket.say({ t: 'pong', id: message.id })
    if (message.t === 'close') listening.delete(socket)
    if (message.t !== 'open') return
    const { stream } = message
    socket.say(served(stream, { served: null, audio: true, talk: message.talk && canTalk }))
    const atMs = wallMs + clockOffMs
    socket.say({ t: 'run', stream, run: 1, source: 'live', atMs, rate: 1, ptsBase: 0 })
    socket.say({ t: 'audio', stream, on: true, reason: null })
    socket.soundConfig(stream)
    listening.set(socket, { stream, zeroMs: wallMs })
  })
  let dials = 0
  const purposes: (ConnectionPurpose | undefined)[] = []
  const dial: DialCarrier = (events) => {
    dials += 1
    const fails = options.failsDials?.includes(dials) === true
    if (!fails && (options.refusesSecond !== true || dials === 1)) return hub.dial(events)
    queueMicrotask(() => events.closed(1008))
    return { kind: 'websocket', waitingBytes: 0, send: () => undefined, close: () => undefined }
  }
  const link = new HubLink(
    {
      mintTicket: async () => ({ ok: true, ticket: 't' }),
      dialerOf: (_hubUrl, _ticket, purpose) => {
        purposes.push(purpose)
        return dial
      },
      random: () => 0,
    },
    HUB,
  )
  const speaker = fakeSpeaker()
  const part: PicturePart = { feed: 1 }
  const news: SoundNews[] = []
  const given: Given[] = []
  const made: State = {
    picture: { part, timeMs: PICTURES.ptsBase, rate: 1 },
    moves: true,
    stepMs: 0,
    isTalking: false,
    picturesArrive: true,
    soundStalls: false,
    deaf: new Set(),
    mute: new Set(),
    profile: 'low',
    clocks: [
      {
        part,
        ...PICTURES,
        heard: options.hubClock === true ? [{ atMs: PICTURES.atMs, timeMs: PICTURES.ptsBase }] : [],
      },
    ],
    asks: [],
  }
  const sound = new ViewSound({
    choice: fakeScreen().choice,
    isMuted: true,
    makeElement: () => speaker.audio,
    pictureNow: () => made.picture,
    holdPicture: () => undefined,
    arrivesLate: () => apart.lateSeen(),
    changed: () => {
      apart.fit()
      fitsPictures()
    },
    tell: (said) => void news.push(said),
    sinceStart: () => 0,
    now: () => performance.now(),
    isServed: () => true,
    random: () => 0,
  })
  const apart: SoundApart = new SoundApart({
    link: link.sound,
    camera: 615,
    sound: {
      get isAsked() {
        return sound.isAsked
      },
      config: (of: PicturePart, config: AudioConfig | null) => sound.config(of, config),
      frame: (of, timeMs, payload) => {
        given.push({ part: of, timeMs, mark: ((payload[0] ?? 0) << 8) | (payload[1] ?? 0) })
        sound.frame(of, timeMs, payload)
      },
    },
    talks: true,
    pictures: () => made.clocks,
    pictureAt: () => (made.picturesArrive ? performance.now() : null),
    isLive: () => true,
    profile: () => made.profile,
    isTalking: () => made.isTalking,
    changed: () => fitsPictures(),
    talk: () => undefined,
    now: () => performance.now(),
  })
  /** What a stream with pictures does when the view's wish for sound changes. */
  let picturesSend = false
  function fitsPictures(): void {
    const { isAsked } = apart.ofPictures
    if (isAsked === picturesSend) return
    picturesSend = isAsked
    made.asks.push(isAsked)
    if (isAsked) apart.ofPictures.config(part, AAC_16K)
  }
  let sent = 0
  const goesOn = async (ms: number): Promise<void> => {
    for (let passed = 0; passed < ms; passed += STEP_MS) {
      wallMs += STEP_MS
      const { picture } = made
      if (picture !== null && made.moves) {
        made.picture = { ...picture, timeMs: picture.timeMs + STEP_MS }
      }
      // The hub has a quarter of a second of the camera beyond the picture on the screen.
      for (; heardAtOf(sent + 1) <= wallMs + 250; sent += 1) {
        if (picturesSend) apart.ofPictures.frame(part, placeOf(sent) + made.stepMs, marked(sent))
        for (const [socket, { stream, zeroMs }] of listening) {
          const isSilent = made.soundStalls || made.deaf.has(socket) || made.mute.has(socket)
          if (socket.closedWith !== null || isSilent) continue
          const header = { kind: 'audio-frame', epoch: 1, run: 1, stream } as const
          const payload = marked(sent, otherEncoding ? 1 : 0)
          socket.media({ ...header, timeMs: heardAtOf(sent) - zeroMs }, payload)
        }
      }
      speaker.passes(STEP_MS)
      await flush(STEP_MS)
    }
  }
  const begins = async (): Promise<void> => {
    await link.acquire()
    sound.begin()
    apart.begin()
    sound.setMuted(false)
    await goesOn(1_000)
  }
  const soundSockets = (): readonly FakeSocket[] =>
    hub.sockets.filter((socket) => socket.said('open').some((open) => open.pictures === false))
  const opens = (): readonly Open[] => hub.sockets.flatMap((socket) => socket.said('open'))
  return {
    ...{ hub, link, speaker, part, news, given, sound, apart, goesOn, begins, soundSockets, opens },
    state: made,
    asks: made.asks,
    dials: () => dials,
    purposes,
    weak: () => weak(link, goesOn),
    /** The hub moves the clock of the pictures: their sound is placed so much later from now on. */
    steps: (stepMs: number): void => {
      const [clock] = made.clocks
      if (clock === undefined) return
      made.stepMs = stepMs
      if (options.hubClock !== true) return
      const timeMs = PICTURES.ptsBase + (wallMs - PICTURES.atMs) + stepMs
      made.clocks = [{ ...clock, heard: [...clock.heard, { atMs: wallMs, timeMs }] }]
    },
  }
}

/** Each frame once, in the order of the camera, from the first that was given. */
const isGapless = (given: readonly Given[]): boolean =>
  given.every(({ mark }, at) => at === 0 || mark === (given[at - 1]?.mark ?? 0) + 1)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the connection for sound', () => {
  it('is not made where the sound arrives in time: the page keeps its one connection', async () => {
    const view = rig()
    await view.begins()
    await view.goesOn(5_000)
    expect(view.dials()).toBe(1)
    expect(view.apart.carries).toBe(false)
    expect(view.speaker.hears()).not.toBeNull()
  })

  it('is made when sound was seen to arrive late while somebody listens, and only then', async () => {
    const view = rig()
    await view.weak()
    await view.link.acquire()
    view.sound.begin()
    view.apart.begin()
    await view.goesOn(2_000)
    // Nobody listens.
    expect(view.dials()).toBe(1)
    view.sound.setMuted(false)
    await view.goesOn(500)
    expect(view.dials()).toBe(2)
    expect(view.soundSockets()).toHaveLength(1)
    expect(view.opens().at(-1)).toMatchObject({ pictures: false, audio: true, profile: 'low' })
    expect(view.opens().at(-1)?.start).toEqual({ kind: 'live', intent: 'glance' })
  })

  it('is one for all who listen on the page, and goes a while after the last of them', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    const other = view.link.sound.hold()
    await other.acquire()
    await view.goesOn(2_000)
    expect(view.dials()).toBe(2)
    expect(view.soundSockets()[0]?.said('open')).toHaveLength(1)
    other.release()
    view.sound.setMuted(true)
    await view.goesOn(SOUND_IDLE_CLOSE_MS - 1_000)
    expect(view.soundSockets()[0]?.closedWith).toBeNull()
    await view.goesOn(2_000)
    expect(view.soundSockets()[0]?.closedWith).not.toBeNull()
    // Sound again: the one connection again, and no third.
    view.sound.setMuted(false)
    await view.goesOn(2_000)
    expect(view.dials()).toBe(3)
    expect(view.hub.sockets.filter((socket) => socket.closedWith === null)).toHaveLength(2)
  })

  it('stays open through a short silence: the idle time starts over with each listener', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(2_000)
    view.sound.setMuted(true)
    await view.goesOn(SOUND_IDLE_CLOSE_MS - 5_000)
    view.sound.setMuted(false)
    await view.goesOn(10_000)
    expect(view.dials()).toBe(2)
    expect(view.apart.carries).toBe(true)
  })
})

describe('a hub that gives no connection for sound', () => {
  it('leaves the sound on the one connection, and is asked three times at most, a minute apart', async () => {
    const view = rig({ refusesSecond: true })
    await view.begins()
    await view.weak()
    await view.goesOn(2_000)
    expect(view.dials()).toBe(2)
    expect(view.link.sound.isWanted).toBe(false)
    const heard = view.given.length
    // Not by itself, and not within the minute, however late the sound is.
    await view.weak()
    await view.goesOn(SOUND_AGAIN_MS - 10_000)
    expect(view.dials()).toBe(2)
    for (let minute = 0; minute < 6; minute += 1) {
      await view.goesOn(SOUND_AGAIN_MS)
      await view.weak()
    }
    expect(view.dials()).toBe(1 + SOUND_DIALS_MAX)
    expect(view.apart.carries).toBe(false)
    // The stream with the pictures was never told to stop, and the person was told nothing.
    expect(view.asks).toEqual([true])
    expect(view.given.length).toBeGreaterThan(heard + 100)
    expect(isGapless(view.given)).toBe(true)
    expect(view.news.map(({ state }) => state)).not.toContain('failed')
    expect(view.speaker.hears()).not.toBeNull()
  })

  it('is asked for none when it has no stream without pictures', async () => {
    const view = rig({ features: ['sound', 'talk'] })
    await view.begins()
    await view.weak()
    await view.goesOn(5_000)
    expect(view.dials()).toBe(1)
    expect(view.asks).toEqual([true])
  })

  it('that loses it: the sound is on the one connection again at once, without a hole', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    expect(view.apart.carries).toBe(true)
    expect(view.asks).toEqual([true, false])
    view.soundSockets()[0]?.drop(1006)
    await flush()
    expect(view.apart.carries).toBe(false)
    expect(view.asks).toEqual([true, false, true])
    await view.goesOn(3_000)
    expect(isGapless(view.given)).toBe(true)
    expect(view.speaker.hears()).not.toBeNull()
    // Not again by itself, nor for sound that is late within the next minute.
    await view.weak()
    await view.goesOn(SOUND_AGAIN_MS - 10_000)
    expect(view.dials()).toBe(2)
    await view.goesOn(10_000)
    expect(view.dials()).toBe(2)
    await view.weak()
    await view.goesOn(2_000)
    expect(view.dials()).toBe(3)
    expect(view.apart.carries).toBe(true)
  })
})

describe('sound that moves to its own connection', () => {
  it('is carried by the stream with the pictures until the other one delivers', async () => {
    const view = rig()
    await view.begins()
    const before = view.given.length
    await view.weak()
    await view.goesOn(3_000)
    expect(view.apart.carries).toBe(true)
    expect(view.asks).toEqual([true, false])
    expect(view.given.length).toBeGreaterThan(before + 30)
    // No frame twice and none missing where one takes over from the other.
    expect(isGapless(view.given)).toBe(true)
    expect(view.sound.loans.outlook).toBeDefined()
    expect(view.news.at(-1)?.state).toBe('heard')
  })

  it('lands where the hub places it on the pictures, read from a frame both brought', async () => {
    // The run of the sound names a clock that is off: the frame itself says where it belongs.
    const view = rig({ clockOffMs: 300 })
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    expect(view.apart.carries).toBe(true)
    for (const { mark, timeMs } of view.given) expect(timeMs).toBe(placeOf(mark))
  })

  it('lands within 80 ms of its picture by the clocks of the two runs, where no frame is the same', async () => {
    const view = rig({ otherEncoding: true })
    await view.begins()
    await view.weak()
    await view.goesOn(500)
    // Both carry it, and nothing says yet where it belongs.
    expect(view.apart.carries).toBe(false)
    await view.goesOn(SOUND_MATCH_MAX_MS + 500)
    expect(view.apart.carries).toBe(true)
    const late = view.given.slice(-20)
    for (const { mark, timeMs } of late) expect(Math.abs(timeMs - placeOf(mark))).toBeLessThan(80)
    for (const { mark, timeMs } of late) expect(Math.abs(timeMs - placeOf(mark))).toBeLessThan(3)
  })

  it('waits for a run of the pictures: without one it has no place', async () => {
    const view = rig()
    view.state.clocks = []
    await view.begins()
    await view.weak()
    await view.goesOn(4_000)
    expect(view.soundSockets()).toHaveLength(1)
    expect(view.apart.carries).toBe(false)
    expect(view.asks).toEqual([true])
    view.state.clocks = [{ part: view.part, ...PICTURES, heard: [] }]
    await view.goesOn(500)
    expect(view.apart.carries).toBe(true)
  })

  it('stops with a picture that stands and goes on with it, and is never ahead of it', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    expect(view.apart.carries).toBe(true)
    const offMs = (): number => {
      const heard = view.speaker.hears()
      if (heard === null) return Number.NEGATIVE_INFINITY
      return placeOf(heard.mark) + heard.intoMs - (view.state.picture?.timeMs ?? 0)
    }
    expect(Math.abs(offMs())).toBeLessThan(80)
    view.state.moves = false
    await view.goesOn(1_000)
    const stoodAt = view.speaker.audio.currentTime
    await view.goesOn(1_000)
    expect(view.speaker.audio.currentTime).toBe(stoodAt)
    view.state.moves = true
    const ahead: number[] = []
    for (let step = 0; step < 150; step += 1) {
      await view.goesOn(STEP_MS)
      if (view.speaker.hears() !== null) ahead.push(offMs())
    }
    expect(ahead.length).toBeGreaterThan(75)
    expect(Math.max(...ahead)).toBeLessThan(50)
    expect(Math.abs(offMs())).toBeLessThan(80)
  })

  it('follows a hub that does not say where it places sound: it looks again every minute', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    expect(view.asks).toEqual([true, false])
    view.state.stepMs = 120
    await view.goesOn(SOUND_CHECK_EVERY_MS)
    // It asked the stream with the pictures for a moment, and let it go again.
    expect(view.asks).toEqual([true, false, true, false])
    expect(view.apart.carries).toBe(true)
    const late = view.given.slice(-10)
    for (const { mark, timeMs } of late) expect(timeMs).toBe(placeOf(mark) + 120)
  })

  it('closes its stream when nobody listens any more', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    const [socket] = view.soundSockets()
    view.sound.setMuted(true)
    await flush()
    expect(socket?.said('close')).toHaveLength(1)
    expect(view.apart.carries).toBe(false)
  })
})

describe('the talk of a view whose sound has its own connection', () => {
  it('goes over that connection, once the sound does', async () => {
    const view = rig()
    await view.begins()
    expect(view.apart.talkStream).toBeNull()
    await view.weak()
    await view.goesOn(3_000)
    const stream = view.apart.talkStream
    expect(stream?.canTalk).toBe(true)
    expect(view.opens().at(-1)).toMatchObject({ pictures: false, talk: true })
    stream?.talk({ t: 'talk.start', talkSid: 'one' })
    await flush()
    expect(view.soundSockets()[0]?.said('talk.start')).toHaveLength(1)
    expect(view.hub.sockets[0]?.said('talk.start')).toHaveLength(0)
  })

  it('stays where it is while a person talks, and moves after', async () => {
    const view = rig()
    await view.begins()
    view.state.isTalking = true
    await view.weak()
    await view.goesOn(3_000)
    expect(view.apart.carries).toBe(true)
    expect(view.apart.talkStream).toBeNull()
    view.state.isTalking = false
    view.apart.talkEnded()
    expect(view.apart.talkStream).not.toBeNull()
  })

  it('stays on the stream with the pictures where the camera cannot be talked to over the other', async () => {
    const view = rig({ canTalk: false })
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    expect(view.apart.carries).toBe(true)
    expect(view.apart.talkStream).toBeNull()
  })
})

describe('a line that is taken for weak', () => {
  it('takes three signs of late sound within ten seconds: fewer say nothing', async () => {
    const view = rig()
    await view.begins()
    view.link.sound.weakSeen()
    await view.goesOn(1_000)
    view.link.sound.weakSeen()
    await view.goesOn(12_000)
    view.link.sound.weakSeen()
    await view.goesOn(1_000)
    view.link.sound.weakSeen()
    await view.goesOn(2_000)
    expect(view.dials()).toBe(1)
    view.link.sound.weakSeen()
    await view.goesOn(2_000)
    expect(view.dials()).toBe(2)
  })

  it('counts late sound that is said with every frame as one sign', async () => {
    const view = rig()
    await view.begins()
    for (let frame = 0; frame < 40; frame += 1) {
      view.link.sound.weakSeen()
      await view.goesOn(STEP_MS)
    }
    await view.goesOn(2_000)
    expect(view.dials()).toBe(1)
  })

  it('names what the connection is for to who dials it, and the address says it to the hub', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(2_000)
    // The connection of the page is dialled without a word, the other one for sound.
    expect(view.purposes[0]).toBeUndefined()
    expect(view.purposes.filter((purpose) => purpose === 'sound').length).toBeGreaterThan(0)
    expect(mediaSocketUrl({ hubUrl: HUB, ticket: 't', purpose: 'sound' })).toMatch(
      /\?ticket=t&sound=1$/,
    )
    expect(mediaSocketUrl({ hubUrl: HUB, ticket: null, purpose: 'sound' })).toMatch(/\?sound=1$/)
    expect(mediaSocketUrl({ hubUrl: HUB, ticket: 't' })).toMatch(/\?ticket=t$/)
  })

  it('gives the connection back where the sound is as late on it, and does not ask again there', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    expect(view.apart.carries).toBe(true)
    await view.goesOn(SOUND_SETTLES_MS)
    for (let sign = 0; sign < 3; sign += 1) {
      view.apart.lateSeen()
      await view.goesOn(1_000)
    }
    await view.goesOn(2_000)
    expect(view.apart.carries).toBe(false)
    expect(view.link.sound.isWanted).toBe(false)
    // The stream with the pictures had it before the other one went: no hole.
    expect(view.asks).toEqual([true, false, true])
    expect(isGapless(view.given)).toBe(true)
    expect(view.soundSockets()[0]?.said('close')).toHaveLength(1)
    for (let minute = 0; minute < 3; minute += 1) {
      await view.weak()
      await view.goesOn(SOUND_AGAIN_MS)
    }
    expect(view.dials()).toBe(2)
    expect(view.news.map(({ state }) => state)).not.toContain('failed')
  })

  it('does not take the sound for as late while it settles after the move, nor long after it', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(1_000)
    expect(view.apart.carries).toBe(true)
    for (let sign = 0; sign < 3; sign += 1) {
      view.apart.lateSeen()
      await view.goesOn(1_000)
    }
    await view.goesOn(SOUND_GAIN_WITHIN_MS)
    for (let sign = 0; sign < 5; sign += 1) {
      view.apart.lateSeen()
      await view.goesOn(1_000)
    }
    expect(view.apart.carries).toBe(true)
    expect(view.link.sound.isWanted).toBe(true)
  })
})

describe('a connection for sound that lets the page down', () => {
  it('is asked for again a minute later when it could not be reached once', async () => {
    const view = rig({ failsDials: [2] })
    await view.begins()
    await view.weak()
    await view.goesOn(2_000)
    expect(view.dials()).toBe(2)
    expect(view.link.sound.isWanted).toBe(false)
    expect(view.asks).toEqual([true])
    await view.goesOn(SOUND_AGAIN_MS)
    await view.weak()
    await view.goesOn(3_000)
    expect(view.dials()).toBe(3)
    expect(view.apart.carries).toBe(true)
    expect(isGapless(view.given)).toBe(true)
  })

  it('stops bringing sound while pictures arrive: the stream with the pictures carries it again', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    expect(view.apart.carries).toBe(true)
    view.state.soundStalls = true
    await view.goesOn(SOUND_STALL_MS + 600)
    expect(view.apart.carries).toBe(false)
    expect(view.asks).toEqual([true, false, true])
    // The connection answers: it is not taken from the others on the page.
    expect(view.link.sound.isWanted).toBe(true)
    await view.goesOn(2_000)
    expect(view.speaker.hears()).not.toBeNull()
    expect(view.news.map(({ state }) => state)).not.toContain('failed')
  })

  it('is not taken for stalled while the pictures stand as well', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    view.state.soundStalls = true
    view.state.picturesArrive = false
    await view.goesOn(SOUND_STALL_MS * 3)
    expect(view.apart.carries).toBe(true)
    expect(view.asks).toEqual([true, false])
  })

  it('leaves nothing open when the link is closed while the connection is made', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    view.link.close()
    await view.goesOn(2_000)
    expect(view.apart.carries).toBe(false)
    expect(view.soundSockets()).toHaveLength(0)
    expect(view.hub.sockets.filter((socket) => socket.closedWith === null)).toHaveLength(0)
    expect(view.asks).toEqual([true])
  })

  it('leaves no stream behind when the view is closed while it opens', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    view.apart.close()
    await view.goesOn(2_000)
    expect(view.soundSockets()).toHaveLength(0)
    await view.goesOn(SOUND_IDLE_CLOSE_MS)
    expect(view.hub.sockets.filter((socket) => socket.closedWith === null)).toHaveLength(1)
  })

  it('hands the sound back before it goes when the page moves to another address', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    const [socket] = view.soundSockets()
    view.link.moveTo(OTHER)
    // The stream with the pictures is asked, and this one carries the sound until it answers.
    expect(view.asks).toEqual([true, false, true])
    expect(socket?.closedWith).toBeNull()
    await view.goesOn(3_000)
    expect(view.apart.carries).toBe(false)
    expect(isGapless(view.given)).toBe(true)
    expect(socket?.closedWith).not.toBeNull()
    expect(view.link.sound.isWanted).toBe(false)
  })
})

describe('a view that changes while its sound has its own connection', () => {
  it('keeps the stream a person talks over when the view is muted, and lets it go after the talk', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    const stream = view.apart.talkStream
    expect(stream).not.toBeNull()
    view.state.isTalking = true
    view.sound.setMuted(true)
    await view.goesOn(500)
    expect(view.soundSockets()[0]?.said('close')).toHaveLength(0)
    expect(view.apart.talkStream).toBe(stream)
    expect(view.apart.carries).toBe(false)
    // Heard again while the talk goes on: the same stream carries it.
    view.sound.setMuted(false)
    await view.goesOn(1_000)
    expect(view.apart.carries).toBe(true)
    expect(view.soundSockets()[0]?.said('open')).toHaveLength(1)
    view.sound.setMuted(true)
    await view.goesOn(500)
    expect(view.apart.talkStream).toBe(stream)
    view.state.isTalking = false
    view.apart.talkEnded()
    await flush()
    expect(view.soundSockets()[0]?.said('close')).toHaveLength(1)
    expect(view.apart.talkStream).toBeNull()
  })

  it('follows the stream that is shown to another quality, while it opens and after, without a hole', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    view.state.profile = 'high'
    view.apart.fit()
    await view.goesOn(3_000)
    const ofSound = (): readonly Open[] => view.opens().filter((open) => open.pictures === false)
    expect(view.apart.carries).toBe(true)
    expect(ofSound().map(({ profile }) => profile)).toEqual(['high'])
    view.state.profile = 'low'
    view.apart.fit()
    await view.goesOn(4_000)
    expect(view.apart.carries).toBe(true)
    expect(ofSound().map(({ profile }) => profile)).toEqual(['high', 'low'])
    expect(view.soundSockets()[0]?.said('close')).toHaveLength(1)
    expect(view.dials()).toBe(2)
    expect(isGapless(view.given)).toBe(true)
  })
})

describe('a hub that says where it places sound on the pictures', () => {
  it('needs no frame compared: the sound takes over once the streams have joined, placed exactly', async () => {
    // No frame is the same on both connections.
    const view = rig({ hubClock: true, otherEncoding: true })
    await view.begins()
    await view.weak()
    await view.goesOn(1_000)
    expect(view.apart.carries).toBe(true)
    expect(view.asks).toEqual([true, false])
    expect(isGapless(view.given)).toBe(true)
    for (const { mark, timeMs } of view.given) expect(timeMs).toBe(placeOf(mark))
  })

  it('follows the clock the moment the hub moves it, later or earlier, and skips no frame', async () => {
    const view = rig({ hubClock: true })
    await view.begins()
    await view.weak()
    await view.goesOn(2_000)
    view.steps(150)
    await view.goesOn(2_000)
    const later = view.given.slice(-10)
    for (const { mark, timeMs } of later) expect(timeMs).toBe(placeOf(mark) + 150)
    view.steps(0)
    await view.goesOn(2_000)
    for (const { mark, timeMs } of view.given.slice(-10)) expect(timeMs).toBe(placeOf(mark))
    await view.goesOn(SOUND_CHECK_EVERY_MS * 2)
    // It never asked the stream with the pictures for its sound again.
    expect(view.asks).toEqual([true, false])
    expect(isGapless(view.given)).toBe(true)
  })
})

describe('a hub that does not say where it places sound', () => {
  it('skips no frame when the clock of the pictures moves back', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    view.steps(120)
    await view.goesOn(SOUND_CHECK_EVERY_MS)
    view.steps(0)
    await view.goesOn(SOUND_CHECK_EVERY_MS + 1_000)
    for (const { mark, timeMs } of view.given.slice(-10)) expect(timeMs).toBe(placeOf(mark))
    expect(isGapless(view.given)).toBe(true)
  })
})

describe('a stream of sound that stops while its connection answers', () => {
  const apart = async (options: RigOptions = {}) => {
    const view = rig(options)
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    const [socket] = view.soundSockets()
    if (socket === undefined) throw new Error('no connection for sound')
    return { view, socket }
  }

  it('is given back by its view alone: the connection stays for the others on the page', async () => {
    const { view, socket } = await apart()
    const other = view.link.sound.hold()
    const shared = await other.acquire()
    view.state.mute.add(socket)
    await view.goesOn(SOUND_STALL_MS + ALIVE_ANSWER_MS + 600)
    expect(view.apart.carries).toBe(false)
    expect(socket.said('close')).toHaveLength(1)
    expect(socket.closedWith).toBeNull()
    expect(shared?.isOpen).toBe(true)
  })

  it('closes a connection that answers no probe', async () => {
    const { view, socket } = await apart()
    view.state.deaf.add(socket)
    await view.goesOn(SOUND_STALL_MS + ALIVE_ANSWER_MS + 600)
    expect(socket.closedWith).not.toBeNull()
    expect(view.link.sound.isWanted).toBe(false)
    expect(view.apart.carries).toBe(false)
  })

  it('never ends a running talk: only the sound goes back, and it is judged after the talk', async () => {
    const { view, socket } = await apart()
    const stream = view.apart.talkStream
    expect(stream).not.toBeNull()
    view.state.isTalking = true
    view.state.mute.add(socket)
    await view.goesOn(SOUND_STALL_MS * 3)
    expect(view.apart.talkStream).toBe(stream)
    expect(view.apart.carries).toBe(false)
    expect(view.asks).toEqual([true, false, true])
    expect(socket.said('close')).toHaveLength(0)
    expect(socket.closedWith).toBeNull()
    view.state.isTalking = false
    view.apart.talkEnded()
    await view.goesOn(500)
    expect(view.apart.talkStream).toBeNull()
    expect(socket.said('close')).toHaveLength(1)
    expect(socket.closedWith).toBeNull()
  })

  it('takes the sound again where it is back before the talk ends', async () => {
    const { view, socket } = await apart()
    view.state.isTalking = true
    view.state.mute.add(socket)
    await view.goesOn(SOUND_STALL_MS * 2)
    view.state.mute.delete(socket)
    await view.goesOn(2_000)
    expect(view.apart.carries).toBe(true)
    view.state.isTalking = false
    view.apart.talkEnded()
    await view.goesOn(500)
    expect(view.apart.talkStream).not.toBeNull()
    expect(socket.said('close')).toHaveLength(0)
  })
})

describe('while the sound is handed back', () => {
  it('starts a new talk on the connection with the pictures', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    expect(view.apart.talkStream).not.toBeNull()
    view.link.moveTo(OTHER)
    // Still carried over the connection for sound, and no talk starts there.
    expect(view.apart.carries).toBe(true)
    expect(view.apart.talkStream).toBeNull()
  })
})

describe('a hub that does not say where it places sound', () => {
  it('is asked for no second connection: it would count it as any other', async () => {
    const view = rig({ features: ['sound', 'talk', 'sound-only'] })
    await view.begins()
    await view.weak()
    await view.goesOn(5_000)
    expect(view.dials()).toBe(1)
    expect(view.link.sound.isWanted).toBe(false)
  })
})

describe('the connection for sound as the others find it', () => {
  const held = async (view: ReturnType<typeof rig>) => {
    await view.link.acquire()
    await view.weak()
    const hold = view.link.sound.hold()
    const connection = await hold.acquire()
    if (connection === null) throw new Error('no connection for sound')
    const socket = view.hub.sockets.at(-1)
    if (socket === undefined) throw new Error('no socket')
    return { hold, connection, socket }
  }

  it.each([
    'tryNow',
    'visible',
  ] as const)('is probed at once on %s, as the one of the page is', async (named) => {
    const view = rig()
    const { connection, socket } = await held(view)
    await view.goesOn(100)
    view.state.deaf.add(socket)
    view.link[named]()
    await view.goesOn(ALIVE_ANSWER_MS + 100)
    expect(connection.isOpen).toBe(false)
    expect(view.link.sound.isWanted).toBe(false)
  })

  it('is not closed by a short wait while it brings sound: one answer may be late', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    const [socket] = view.soundSockets()
    if (socket === undefined) throw new Error('no connection for sound')
    const hold = view.link.sound.hold()
    const connection = await hold.acquire()
    if (connection === null) throw new Error('no connection for sound')
    // The line stands still for a moment, as where a packet is sent again.
    view.state.deaf.add(socket)
    hold.probe(connection, SIGN_OF_LIFE_MS)
    await view.goesOn(SIGN_OF_LIFE_MS + 200)
    view.state.deaf.delete(socket)
    await view.goesOn(ALIVE_ANSWER_MS)
    expect(socket.closedWith).toBeNull()
    expect(view.apart.carries).toBe(true)
  })

  it('is closed after the longer wait where it brought sound and is dead', async () => {
    const view = rig()
    await view.begins()
    await view.weak()
    await view.goesOn(3_000)
    const [socket] = view.soundSockets()
    if (socket === undefined) throw new Error('no connection for sound')
    const hold = view.link.sound.hold()
    const connection = await hold.acquire()
    if (connection === null) throw new Error('no connection for sound')
    view.state.deaf.add(socket)
    hold.probe(connection, SIGN_OF_LIFE_MS)
    await view.goesOn(ALIVE_ANSWER_MS + 100)
    expect(socket.closedWith).not.toBeNull()
  })

  it('is closed by a short wait where it was quiet before', async () => {
    const view = rig()
    const { hold, connection, socket } = await held(view)
    await view.goesOn(SOUND_LIVELY_MS + 500)
    view.state.deaf.add(socket)
    hold.probe(connection, SIGN_OF_LIFE_MS)
    await view.goesOn(SIGN_OF_LIFE_MS + 100)
    expect(connection.isOpen).toBe(false)
  })

  it('is not closed under a running talk by a wait shorter than its own for a dead line', async () => {
    const view = rig()
    const { hold, connection, socket } = await held(view)
    const talk = connection.stream({
      events: { message: () => undefined, media: () => undefined, lost: () => undefined },
      bufferMs: () => 0,
    })
    const speaks = async (ms: number): Promise<void> => {
      for (let passed = 0; passed < ms; passed += 100) {
        talk?.voice(passed, Uint8Array.of(1))
        await view.goesOn(100)
      }
    }
    await speaks(SOUND_LIVELY_MS + 500)
    view.state.deaf.add(socket)
    hold.probe(connection, SIGN_OF_LIFE_MS)
    await speaks(ALIVE_ANSWER_MS + 500)
    expect(connection.isOpen).toBe(true)
    // Its answer comes late, and it lives.
    view.state.deaf.delete(socket)
    connection.ping()
    await speaks(PONG_MAX_MS)
    expect(connection.isOpen).toBe(true)
    // One that answers nothing for as long as a dead line does is closed, talk or not.
    view.state.deaf.add(socket)
    hold.probe(connection, SIGN_OF_LIFE_MS)
    await speaks(PONG_MAX_MS + 200)
    expect(connection.isOpen).toBe(false)
  })

  it('counts one failed dial once, however many wait for it', async () => {
    const view = rig({ failsDials: [2] })
    await view.link.acquire()
    await view.weak()
    const holds = Array.from({ length: SOUND_DIALS_MAX }, () => view.link.sound.hold())
    const taken = await Promise.all(holds.map((hold) => hold.acquire()))
    expect(taken).toEqual(holds.map(() => null))
    await view.goesOn(SOUND_AGAIN_MS)
    await view.weak()
    expect(view.link.sound.isWanted).toBe(true)
    expect(await holds[0]?.acquire()).not.toBeNull()
  })

  it('is not closed under a talk on it when another view asks after the page moved', async () => {
    const view = rig()
    const { hold, connection } = await held(view)
    view.link.moveTo(OTHER)
    await view.link.acquire()
    await view.weak()
    const other = view.link.sound.hold()
    await other.acquire()
    await view.goesOn(500)
    expect(connection.isOpen).toBe(true)
    // Let go by who was on it: the new address is asked then.
    hold.release()
    const next = await other.acquire()
    expect(connection.isOpen).toBe(false)
    expect(next?.isOpen).toBe(true)
  })
})
