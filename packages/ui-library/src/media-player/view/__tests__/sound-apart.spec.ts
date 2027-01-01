/**
 * The sound of a view on the page's connection for sound: a hub that is a script, the real link, the
 * real sound of a view and its sink, and a speaker that plays by the clock of the test. The stream
 * with the pictures is the test itself: it sends its sound whenever it is asked to.
 */
import type { AudioConfig, MediaFeature, PageMessage } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type DialCarrier, HubLink, SOUND_AGAIN_MS, SOUND_IDLE_CLOSE_MS } from '../../connection'
import { AAC_16K, type FakeSocket, fakeHub } from '../../connection/__tests__/fake-hub'
import type { PictureMoment, PicturePart } from '../../sink'
import { fakeScreen } from '../../sink/__tests__/fake-media'
import { fakeSpeaker } from '../../sink/__tests__/fake-speaker'
import { SOUND_CHECK_EVERY_MS, SOUND_MATCH_MAX_MS, SoundApart } from '../sound-apart'
import type { SoundNews } from '../sound-news'
import { ViewSound } from '../view-sound'
import type { LiveClock } from '../view-stream'
import { flush, HUB, type Open, served } from './view-rig'

const FRAME_MS = 64
const STEP_MS = 16
const FEATURES: readonly MediaFeature[] = ['sound', 'talk', 'sound-only']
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
  clocks: readonly LiveClock[]
  /** Times the stream with the pictures was asked for its sound, or told to stop. */
  readonly asks: boolean[]
}

interface RigOptions {
  readonly features?: readonly MediaFeature[]
  /** The hub lets the page have one connection, and no second one. */
  readonly refusesSecond?: boolean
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
  const dial: DialCarrier = (events) => {
    dials += 1
    if (options.refusesSecond !== true || dials === 1) return hub.dial(events)
    queueMicrotask(() => events.closed(1008))
    return { kind: 'websocket', waitingBytes: 0, send: () => undefined, close: () => undefined }
  }
  const link = new HubLink(
    { mintTicket: async () => ({ ok: true, ticket: 't' }), dialerOf: () => dial, random: () => 0 },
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
    clocks: [{ part, ...PICTURES }],
    asks: [],
  }
  const sound = new ViewSound({
    choice: fakeScreen().choice,
    isMuted: true,
    makeElement: () => speaker.audio,
    pictureNow: () => made.picture,
    holdPicture: () => undefined,
    arrivesLate: () => link.sound.weakSeen(),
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
    isLive: () => true,
    profile: () => 'low',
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
          if (socket.closedWith !== null) continue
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
    view.link.sound.weakSeen()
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
    view.link.sound.weakSeen()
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
    view.link.sound.weakSeen()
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
  it('leaves the sound on the one connection, and is not asked again', async () => {
    const view = rig({ refusesSecond: true })
    await view.begins()
    view.link.sound.weakSeen()
    await view.goesOn(2_000)
    expect(view.dials()).toBe(2)
    expect(view.link.sound.isWanted).toBe(false)
    const heard = view.given.length
    for (let minute = 0; minute < 5; minute += 1) {
      view.link.sound.weakSeen()
      await view.goesOn(SOUND_AGAIN_MS)
    }
    expect(view.dials()).toBe(2)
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
    view.link.sound.weakSeen()
    await view.goesOn(5_000)
    expect(view.dials()).toBe(1)
    expect(view.asks).toEqual([true])
  })

  it('that loses it: the sound is on the one connection again at once, without a hole', async () => {
    const view = rig()
    await view.begins()
    view.link.sound.weakSeen()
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
    view.link.sound.weakSeen()
    await view.goesOn(SOUND_AGAIN_MS - 10_000)
    expect(view.dials()).toBe(2)
    await view.goesOn(10_000)
    expect(view.dials()).toBe(2)
    view.link.sound.weakSeen()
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
    view.link.sound.weakSeen()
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
    view.link.sound.weakSeen()
    await view.goesOn(3_000)
    expect(view.apart.carries).toBe(true)
    for (const { mark, timeMs } of view.given) expect(timeMs).toBe(placeOf(mark))
  })

  it('lands within 80 ms of its picture by the clocks of the two runs, where no frame is the same', async () => {
    const view = rig({ otherEncoding: true })
    await view.begins()
    view.link.sound.weakSeen()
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
    view.link.sound.weakSeen()
    await view.goesOn(4_000)
    expect(view.soundSockets()).toHaveLength(1)
    expect(view.apart.carries).toBe(false)
    expect(view.asks).toEqual([true])
    view.state.clocks = [{ part: view.part, ...PICTURES }]
    await view.goesOn(500)
    expect(view.apart.carries).toBe(true)
  })

  it('stops with a picture that stands and goes on with it, and is never ahead of it', async () => {
    const view = rig()
    await view.begins()
    view.link.sound.weakSeen()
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

  it('follows the hub when it moves the clock of the pictures: it looks again every few minutes', async () => {
    const view = rig()
    await view.begins()
    view.link.sound.weakSeen()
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
    view.link.sound.weakSeen()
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
    view.link.sound.weakSeen()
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
    view.link.sound.weakSeen()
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
    view.link.sound.weakSeen()
    await view.goesOn(3_000)
    expect(view.apart.carries).toBe(true)
    expect(view.apart.talkStream).toBeNull()
  })
})
