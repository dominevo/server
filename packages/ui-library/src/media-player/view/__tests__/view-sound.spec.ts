/** The sound of a whole view: what the hub is asked for, and what the owner hears of it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AAC_16K, type FakeSocket } from '../../connection/__tests__/fake-hub'
import { fakeScreen } from '../../sink/__tests__/fake-media'
import { type FakeSpeaker, fakeSpeaker } from '../../sink/__tests__/fake-speaker'
import type { SoundNews } from '../sound-news'
import { REPORT_EVERY_MS, ViewSound } from '../view-sound'
import { accepts, delivers, flush, type Rig, type RigOptions, rig } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const FRAME_MS = 64

interface Listening {
  readonly view: Rig
  readonly speaker: FakeSpeaker
  /** Pictures and sound arrive, are drawn and heard. */
  readonly goesOn: (ms: number) => Promise<void>
  readonly states: () => readonly SoundNews['state'][]
  readonly last: () => SoundNews | undefined
  readonly said: () => readonly boolean[]
}

interface ListeningOptions extends RigOptions {
  /** Whether the hub says how a stream sounds: each time it is asked, `once` for a stream, or not. */
  readonly configs?: 'once' | boolean
  /** So long after its picture the sound arrives. */
  readonly lateMs?: number
}

/** A camera with sound; the hub sends it only while it was asked for. */
function listening(given: ListeningOptions = {}): Listening {
  const { configs = true, lateMs = 0, ...options } = given
  const speaker = fakeSpeaker()
  const isSent = new Map<FakeSocket, Map<number, boolean>>()
  const sent = (socket: FakeSocket): Map<number, boolean> => {
    const known = isSent.get(socket) ?? new Map<number, boolean>()
    isSent.set(socket, known)
    return known
  }
  const starts = (socket: FakeSocket, stream: number, on: boolean): void => {
    if ((sent(socket).get(stream) ?? false) === on) return
    const isFirst = !sent(socket).has(stream)
    sent(socket).set(stream, on)
    socket.say({ t: 'audio', stream, on, reason: on ? null : 'not-asked' })
    if (on && (configs === true || (configs === 'once' && isFirst))) socket.soundConfig(stream)
  }
  const view = rig({
    speaker,
    onOpen: (open, socket) => {
      accepts(open, socket, { audio: true })
      delivers(socket, open.stream)
      starts(socket, open.stream, open.audio)
    },
    ...options,
  })
  let at = 80
  let isBurst = lateMs > 0
  const pictures = 40
  const goesOn = async (ms: number): Promise<void> => {
    for (let passed = 0; passed < ms; passed += pictures) {
      const socket = view.hub.last()
      const asked = socket.said('setAudio')
      // As much as a hub sends at once.
      for (; isBurst && at < 200; at += pictures) socket.picture(1, at + pictures)
      isBurst = false
      at += pictures
      for (const stream of view.openStreams()) {
        const on = asked.findLast((one) => one.stream === stream)?.on
        if (on !== undefined) starts(socket, stream, on)
        socket.picture(stream, at)
        const soundAt = at - lateMs
        const isDue = Math.floor(soundAt / FRAME_MS) !== Math.floor((soundAt - pictures) / FRAME_MS)
        const frame = Math.floor(soundAt / FRAME_MS) * FRAME_MS
        if (isDue && frame >= 0 && sent(socket).get(stream) === true) socket.sound(stream, frame)
      }
      await flush(pictures)
      const { video } = view.screen
      view.screen.draw(video.currentTime + (pictures * video.playbackRate) / 1000)
      speaker.passes(pictures)
    }
  }
  const news = (): readonly SoundNews[] => view.events.sound.mock.calls.map(([said]) => said)
  return {
    view,
    speaker,
    goesOn,
    states: () => news().map(({ state }) => state),
    last: () => news().at(-1),
    said: () =>
      view.hub
        .last()
        .said('setAudio')
        .map(({ on }) => on),
  }
}

const begun = async (options: ListeningOptions = {}): Promise<Listening> => {
  const made = listening(options)
  made.view.session.start()
  await made.view.drawn()
  await made.goesOn(1_000)
  return made
}

describe('a muted view', () => {
  it('asks for no sound, makes no element, and says that there is some', async () => {
    const { view, speaker, last } = await begun()
    expect(view.opens().map(({ audio }) => audio)).toEqual([false])
    expect(view.hub.last().said('setAudio')).toEqual([])
    expect(speaker.plays()).toBe(0)
    expect(last()).toMatchObject({ state: 'muted', isThere: true })
  })
})

describe('the report of the sound', () => {
  it('counts the holes of every element since the last unmuting, and starts again with the next', async () => {
    const { view, goesOn, last } = await begun()
    view.session.setMuted(false)
    await goesOn(3_000)
    // Nothing between the sound that came and this.
    view.hub.last().sound(1, 64 * 200)
    view.session.setMuted(true)
    expect(last()?.report).toMatchObject({ holes: 1, stalls: 0 })
    view.session.setMuted(false)
    expect(last()?.report).toMatchObject({ holes: 0, stalls: 0 })
  })
})

describe('the report of sound that is on', () => {
  const again = ({ view }: Listening): readonly SoundNews[] =>
    view.events.sound.mock.calls.map(([said]) => said).filter(({ isAgain }) => isAgain === true)

  it('is said again by the clock when something happened, and not when nothing did', async () => {
    const made = await begun()
    made.view.session.setMuted(false)
    await made.goesOn(3_000)
    // The speaker gives nothing for a second: the person hears that.
    for (let passed = 0; passed < 1_000; passed += 40) await flush(40)
    await made.goesOn(REPORT_EVERY_MS)
    expect(again(made)).toHaveLength(1)
    const { report } = again(made)[0] ?? {}
    expect(report?.quiets).toBeGreaterThanOrEqual(1)
    expect(report?.longestQuietMs).toBeGreaterThanOrEqual(900)
    // The line stood for that second, once: nothing to wait for.
    expect(report).toMatchObject({ heldMs: 0, lateBunches: 1 })
    await made.goesOn(2 * REPORT_EVERY_MS)
    expect(again(made)).toHaveLength(1)
  })

  it('is not said by the clock while it is muted', async () => {
    const made = await begun()
    made.view.session.setMuted(false)
    await made.goesOn(3_000)
    for (let passed = 0; passed < 1_000; passed += 40) await flush(40)
    await made.goesOn(1_000)
    made.view.session.setMuted(true)
    await made.goesOn(2 * REPORT_EVERY_MS)
    expect(again(made)).toHaveLength(0)
  })
})

describe('unmuting', () => {
  it('asks the hub, is heard, and says after how long and how far from the picture', async () => {
    const { view, speaker, goesOn, states, last, said } = await begun()
    view.session.setMuted(false)
    // In the same call, for a browser that wants a touch.
    expect(speaker.plays()).toBe(1)
    await goesOn(3_000)
    expect(said()).toEqual([true])
    expect(speaker.audio.muted).toBe(false)
    expect(states()).toEqual(['muted', 'waiting', 'heard'])
    const { report } = last() ?? {}
    expect(report?.heardAfterMs).toBeGreaterThan(0)
    expect(report?.heardAfterMs).toBeLessThan(1_500)
    view.session.setMuted(true)
    expect(Math.abs(last()?.report.offsetMs ?? 999)).toBeLessThan(150)
    expect(last()).toMatchObject({ state: 'muted', report: { heardAfterMs: expect.any(Number) } })
  })

  it('can be taken back: nothing is sent and nothing can be heard', async () => {
    const { view, speaker, goesOn, said } = await begun()
    view.session.setMuted(false)
    await goesOn(2_000)
    view.session.setMuted(true)
    expect(speaker.audio.muted).toBe(true)
    expect(speaker.audio.paused).toBe(true)
    expect(speaker.source()).toBeNull()
    await goesOn(1_000)
    expect(said()).toEqual([true, false])
    expect(speaker.audio.paused).toBe(true)
  })

  it('before the hub has answered is asked for once it has', async () => {
    const { view, said, goesOn, states } = listening({ roundTripMs: 200 })
    view.session.start()
    await flush(300)
    expect(view.opens().map(({ audio }) => audio)).toEqual([false])
    view.session.setMuted(false)
    await flush(50)
    expect(said()).toEqual([])
    await flush(400)
    await view.drawn()
    await goesOn(2_000)
    expect(said()).toEqual([true])
    expect(states().at(-1)).toBe('heard')
  })

  it('can come with the opening', async () => {
    const { view, states, said } = await begun({ isMuted: false })
    expect(view.opens().map(({ audio }) => audio)).toEqual([true])
    expect(said()).toEqual([])
    expect(states().at(-1)).toBe('heard')
  })
})

describe('sound that is not heard', () => {
  it('for want of a touch: the owner is told, and the next touch in the page starts it', async () => {
    const made = await begun()
    made.speaker.needsTouch = true
    made.view.session.setMuted(false)
    await made.goesOn(1_000)
    expect(made.last()?.state).toBe('blocked')
    expect(made.speaker.plays()).toBe(1)
    made.speaker.needsTouch = false
    document.body.dispatchEvent(new Event('pointerup', { bubbles: true }))
    await made.goesOn(1_500)
    expect(made.last()?.state).toBe('heard')
    const plays = made.speaker.plays()
    document.body.dispatchEvent(new Event('pointerup', { bubbles: true }))
    expect(made.speaker.plays()).toBe(plays)
  })

  it('for want of a touch: or the next time the owner unmutes it', async () => {
    const made = await begun()
    made.speaker.needsTouch = true
    made.view.session.setMuted(false)
    await made.goesOn(200)
    expect(made.last()?.state).toBe('blocked')
    made.speaker.needsTouch = false
    made.view.session.setMuted(false)
    await made.goesOn(1_500)
    expect(made.last()?.state).toBe('heard')
  })

  it('because the hub stops it, with its reason, until it comes back', async () => {
    const { view, goesOn, last } = await begun({ isMuted: false })
    view.hub.last().say({ t: 'audio', stream: 1, on: false, reason: 'failed' })
    expect(last()).toMatchObject({ state: 'silent', reason: 'failed' })
    view.hub.last().say({ t: 'audio', stream: 1, on: true, reason: null })
    await goesOn(1_000)
    expect(last()?.state).toBe('heard')
  })

  it('because there is none, or the hub is an older one: nothing is asked for', async () => {
    const made = await begun({
      onOpen: (open, socket) => {
        accepts(open, socket)
        delivers(socket, open.stream)
      },
    })
    made.view.session.setMuted(false)
    await made.goesOn(200)
    expect(made.last()).toMatchObject({ state: 'silent', reason: 'no-track', isThere: false })
    expect(made.said()).toEqual([])
  })

  it('because the hub refuses to send it: the picture goes on', async () => {
    const { view, last } = await begun()
    view.session.setMuted(false)
    view.hub.last().say({
      t: 'refused',
      stream: 1,
      command: 'setAudio',
      reason: 'busy',
      fallback: false,
    })
    expect(last()).toMatchObject({ state: 'silent', reason: 'busy' })
    expect(view.openStreams()).toEqual([1])
    expect(view.events.trouble).not.toHaveBeenCalled()
  })

  it('but not because of the answer to what was asked before', async () => {
    const { view, states } = await begun({ isMuted: false })
    view.session.setMuted(true)
    view.session.setMuted(false)
    view.hub.last().say({ t: 'audio', stream: 1, on: false, reason: 'not-asked' })
    expect(states().at(-1)).toBe('waiting')
  })

  it('at another speed than that of life', async () => {
    const heardAt = async (rate: number): Promise<boolean> => {
      const { view, speaker } = await begun({ isMuted: false })
      const before = speaker.source()
      const socket = view.hub.last()
      const run = { source: 'live', atMs: 9_000, ptsBase: 0 } as const
      socket.say({ t: 'run', stream: 1, run: 2, rate, ...run })
      socket.config(1, undefined, 2, 2)
      socket.soundConfig(1, undefined, 2)
      for (let at = 0; at < 1_000; at += 40) {
        socket.picture(1, at, { keyframe: at === 0 }, 8, 2)
        socket.sound(1, Math.round(at / 40) * FRAME_MS, 2)
        await flush(40)
        view.screen.draw(view.screen.video.currentTime + 0.04)
        speaker.passes(40)
      }
      return speaker.source() !== before
    }
    expect(await heardAt(1)).toBe(true)
    expect(await heardAt(2)).toBe(false)
  })

  it('because the element breaks: one failure for each pause, and the picture goes on', async () => {
    const { view, speaker, goesOn, states, said } = await begun({ isMuted: false })
    speaker.audio.dispatchEvent(new Event('error'))
    speaker.audio.dispatchEvent(new Event('error'))
    expect(states().filter((state) => state === 'failed')).toHaveLength(1)
    await goesOn(500)
    // Nobody listens meanwhile.
    expect(said()).toEqual([false])
    await goesOn(2_500)
    expect(said()).toEqual([false, true])
    expect(states().at(-1)).toBe('heard')
    speaker.audio.dispatchEvent(new Event('error'))
    speaker.audio.dispatchEvent(new Event('error'))
    expect(states().filter((state) => state === 'failed')).toHaveLength(2)
    expect(view.events.trouble).not.toHaveBeenCalled()
    expect(view.opens()).toHaveLength(1)
  })

  it('because the device cannot decode it: said once, and the picture goes on', async () => {
    const made = await begun({ isMuted: false, canPlay: (mime) => !mime.startsWith('audio') })
    expect(made.last()).toMatchObject({ state: 'silent', reason: 'codec' })
    await made.goesOn(20_000)
    expect(made.states().filter((state) => state === 'silent')).toHaveLength(1)
    expect(made.states()).not.toContain('failed')
    expect(made.view.events.trouble).not.toHaveBeenCalled()
  })

  it('because its config cannot be read: said once, until a good one comes', async () => {
    const made = await begun({ isMuted: false })
    made.view.hub.last().soundConfig(1, { ...AAC_16K, specificConfig: Uint8Array.of(0) })
    await made.goesOn(1_000)
    expect(made.last()).toMatchObject({ state: 'silent', reason: 'no usable config' })
    expect(made.states().filter((state) => state === 'silent')).toHaveLength(1)
    made.view.hub.last().soundConfig(1)
    await made.goesOn(1_000)
    expect(made.last()).toMatchObject({ state: 'heard', reason: null })
  })

  it('because its config is no config at all', async () => {
    const made = await begun({ isMuted: false })
    made.view.hub.last().brokenSoundConfig(1)
    await made.goesOn(1_000)
    expect(made.last()).toMatchObject({ state: 'silent', reason: 'no usable config' })
  })

  it('because no config came before it: said once, until there is one', async () => {
    const made = await begun({ isMuted: false, configs: false })
    await made.goesOn(1_000)
    expect(made.last()).toMatchObject({ state: 'silent', reason: 'no config' })
    expect(made.states().filter((state) => state === 'silent')).toHaveLength(1)
    made.view.hub.last().soundConfig(1)
    await made.goesOn(1_000)
    expect(made.last()?.state).toBe('heard')
  })

  it('because the device is too slow: said, and tried again after longer and longer pauses', async () => {
    const made = await begun()
    made.speaker.startsAfterMs = Number.POSITIVE_INFINITY
    made.view.session.setMuted(false)
    await made.goesOn(60_000)
    const failures = made.view.events.sound.mock.calls.filter(([{ state }]) => state === 'failed')
    expect(failures[0]?.[0].reason).toBe('cannot keep up')
    expect(failures.length).toBeGreaterThan(1)
    expect(failures.length).toBeLessThan(12)
    expect(made.view.events.trouble).not.toHaveBeenCalled()
    made.speaker.startsAfterMs = 0
    await made.goesOn(40_000)
    expect(made.last()?.state).toBe('heard')
  })

  it('told to a page that closes the view then: it is not tried again', async () => {
    const made = await begun({ isMuted: false })
    made.view.events.sound.mockImplementation(({ state }) => {
      if (state === 'failed') made.view.session.close()
    })
    made.speaker.audio.dispatchEvent(new Event('error'))
    const sources = made.speaker.sources()
    await made.goesOn(40_000)
    expect(made.speaker.sources()).toBe(sources)
  })

  it('while the page was in the background: tried again as soon as it is back', async () => {
    const made = await begun()
    made.speaker.startsAfterMs = Number.POSITIVE_INFINITY
    made.view.session.setMuted(false)
    made.view.session.hidden()
    await made.goesOn(60_000)
    while (made.last()?.state !== 'failed') await made.goesOn(40)
    made.speaker.startsAfterMs = 0
    made.view.session.visible()
    await made.goesOn(1_500)
    expect(made.last()?.state).toBe('heard')
    // The pause of the last failure is over as well.
    const sources = made.speaker.sources()
    await made.goesOn(40_000)
    expect(made.speaker.sources()).toBe(sources)
  })

  it('because the hub refuses the camera for good: said, and nothing runs', async () => {
    const refusal = { t: 'refused', command: 'open', reason: 'codec-unsupported' } as const
    const { view, last } = listening({
      isMuted: false,
      onOpen: ({ stream }, socket) => socket.say({ ...refusal, stream, fallback: false }),
    })
    view.session.start()
    await flush(1_000)
    expect(view.events.state).toHaveBeenLastCalledWith(expect.objectContaining({ isFinal: true }))
    expect(last()).toMatchObject({ state: 'silent', reason: 'no-picture' })
  })
})

describe('a hub that says the config of a stream only once', () => {
  it('is heard after muting and unmuting', async () => {
    const made = await begun({ isMuted: false, configs: 'once' })
    expect(made.last()?.state).toBe('heard')
    made.view.session.setMuted(true)
    await made.goesOn(500)
    made.view.session.setMuted(false)
    await made.goesOn(1_500)
    expect(made.last()?.state).toBe('heard')
  })

  it('is heard again after the element broke', async () => {
    const made = await begun({ isMuted: false, configs: 'once' })
    made.speaker.audio.dispatchEvent(new Event('error'))
    expect(made.last()?.state).toBe('failed')
    await made.goesOn(4_000)
    expect(made.last()?.state).toBe('heard')
  })
})

describe('sound that the hub has to convert first, 180 ms late', () => {
  /** A frame is sent when all of it is there. */
  const LATE_MS = 180 + FRAME_MS

  /** Newest picture against the one on the screen. */
  const lagOf = ({ view }: Listening): number => {
    const buffered = view.screen.source().buffer?.buffered
    const newest = buffered?.end(buffered.length - 1) ?? 0
    return Math.round((newest - view.screen.video.currentTime) * 1000)
  }

  it('is at its picture, which is shown a little later for it and never stands', async () => {
    const made = await begun({ lateMs: LATE_MS })
    const before = lagOf(made)
    made.view.session.setMuted(false)
    const rates = new Set<number>()
    for (let passed = 0; passed < 8_000; passed += 40) {
      const { currentTime } = made.view.screen.video
      await made.goesOn(40)
      expect(made.view.screen.video.currentTime).toBeGreaterThan(currentTime + 0.035)
      rates.add(made.view.screen.video.playbackRate)
    }
    expect([...rates].sort()).toEqual([0.95, 1])
    expect(lagOf(made) - before).toBeGreaterThan(40)
    expect(lagOf(made) - before).toBeLessThanOrEqual(150)
    expect(made.last()?.state).toBe('heard')
    made.view.session.setMuted(true)
    expect(Math.abs(made.last()?.report.offsetMs ?? 999)).toBeLessThan(60)
    expect(made.last()?.report.restarts).toBe(0)
    await made.goesOn(4_000)
    expect(Math.abs(lagOf(made) - before)).toBeLessThanOrEqual(80)
    expect(made.view.screen.video.playbackRate).toBe(1)
  })

  it('costs a muted view nothing', async () => {
    const made = await begun({ lateMs: LATE_MS })
    const before = lagOf(made)
    await made.goesOn(5_000)
    expect(lagOf(made)).toBe(before)
  })

  it('costs nothing either when it is not late', async () => {
    const made = await begun({ isMuted: false })
    const before = lagOf(made)
    await made.goesOn(5_000)
    expect(lagOf(made)).toBe(before)
  })

  it('is heard also when it is later than any picture was shown before', async () => {
    const made = await begun({ lateMs: 400 })
    made.view.session.setMuted(false)
    await made.goesOn(8_000)
    expect(made.last()?.state).toBe('heard')
    expect(lagOf(made)).toBeLessThanOrEqual(480)
  })

  it('holds the picture back only so far, however late it is', async () => {
    const made = await begun({ lateMs: 700 })
    const before = lagOf(made)
    made.view.session.setMuted(false)
    await made.goesOn(20_000)
    expect(lagOf(made) - before).toBeLessThanOrEqual(190)
    expect(made.view.events.trouble).not.toHaveBeenCalled()
  })
})

describe('what does not touch the sound that plays', () => {
  it('its config, said again with a later epoch', async () => {
    const { view, speaker, goesOn, states } = await begun({ isMuted: false })
    const source = speaker.source()
    for (let epoch = 2; epoch < 6; epoch += 1) {
      view.hub.last().soundConfig(1, AAC_16K, 1, epoch)
      await goesOn(500)
    }
    expect(speaker.source()).toBe(source)
    expect(states().at(-1)).toBe('heard')
    expect(states().filter((state) => state === 'heard')).toHaveLength(1)
  })

  it('another quality of the pictures, decided by the hub', async () => {
    const { view, speaker, goesOn, states } = await begun({ isMuted: false })
    const source = speaker.source()
    const socket = view.hub.last()
    socket.config(1, 'avc1.640028', 2)
    socket.picture(1, 1_060, { keyframe: true })
    await goesOn(2_000)
    expect(speaker.source()).toBe(source)
    expect(states().at(-1)).toBe('heard')
    expect(states().filter((state) => state === 'heard')).toHaveLength(1)
  })
})

describe('what the person chose stays', () => {
  it('with another quality: both streams may have sound, and one element plays', async () => {
    const { view, speaker, goesOn, states } = await begun({ isMuted: false })
    view.session.setQuality('high')
    await flush()
    expect(view.opens().map(({ audio }) => audio)).toEqual([true, true])
    await goesOn(3_000)
    expect(view.openStreams()).toEqual([2])
    expect(states().at(-1)).toBe('heard')
    expect(speaker.audio.muted).toBe(false)
  })

  it('with another quality that has no sound: the owner is told', async () => {
    const made = await begun({ isMuted: false })
    const { view } = made
    view.session.setQuality('high')
    await flush()
    view.hub.last().say({ t: 'audio', stream: 2, on: false, reason: 'failed' })
    expect(made.last()?.state).toBe('heard')
    await made.goesOn(2_000)
    expect(view.openStreams()).toEqual([2])
    expect(made.last()).toMatchObject({ state: 'silent', reason: 'failed' })
  })

  it('while a stream that is not shown yet has sound that cannot be played', async () => {
    const made = await begun({ isMuted: false })
    const { view } = made
    view.session.setQuality('high')
    await flush()
    view.hub.last().brokenSoundConfig(2)
    view.hub.last().sound(2, 0)
    expect(made.last()?.state).toBe('heard')
    await made.goesOn(2_000)
    expect(view.openStreams()).toEqual([2])
    expect(made.last()).toMatchObject({ state: 'silent', reason: 'no usable config' })
    // The one that is shown next has good sound.
    view.session.setQuality('mid')
    await flush()
    await made.goesOn(2_000)
    expect(view.openStreams()).toEqual([3])
    expect(made.last()?.state).toBe('heard')
  })

  it('with another connection', async () => {
    const { view, goesOn, last } = await begun({ isMuted: false })
    view.hub.last().drop(1006)
    await flush()
    await view.drawn()
    await goesOn(2_000)
    expect(view.opens().map(({ audio }) => audio)).toEqual([true, true])
    expect(last()?.state).toBe('heard')
  })
})

describe('the end', () => {
  it('makes nothing when it begins after it was closed', () => {
    const makeElement = vi.fn(() => fakeSpeaker().audio)
    const tell = vi.fn()
    const sound = new ViewSound({
      choice: fakeScreen().choice,
      isMuted: false,
      makeElement,
      pictureNow: () => null,
      holdPicture: () => {},
      changed: () => {},
      tell,
      sinceStart: () => 0,
      now: () => 0,
      isServed: () => null,
    })
    sound.close()
    sound.begin()
    expect(makeElement).not.toHaveBeenCalled()
    expect(tell).not.toHaveBeenCalled()
  })

  it('of the view is the end of the sound, and tells how it went', async () => {
    const { view, speaker, last } = await begun({ isMuted: false })
    view.session.close()
    expect(last()).toMatchObject({
      state: 'ended',
      report: { askedMs: 0, heardAfterMs: expect.any(Number), offsetMs: expect.any(Number) },
    })
    expect(speaker.source()).toBeNull()
    view.session.setMuted(false)
    expect(speaker.audio.paused).toBe(true)
  })

  it('of the right to see the camera: nothing is heard, or runs, until there is a stream', async () => {
    const made = await begun({ isMuted: false })
    const { view, speaker, goesOn } = made
    const loses = async (stream: number): Promise<void> => {
      view.session.setQuality(stream === 2 ? 'high' : 'mid')
      await flush()
      const reason = 'scope'
      const refusal = { t: 'refused', stream, command: 'open', reason, fallback: false } as const
      view.hub.last().say(refusal)
    }
    await loses(2)
    expect(speaker.source()).toBeNull()
    expect(speaker.audio.paused).toBe(true)
    expect(made.last()).toMatchObject({ state: 'silent', reason: 'no-picture' })
    const plays = speaker.plays()
    const timers = vi.getTimerCount()
    await flush(60_000)
    expect(speaker.plays()).toBe(plays)
    expect(vi.getTimerCount()).toBeLessThanOrEqual(timers)
    // Nor by muting and unmuting: there is nothing to hear.
    view.session.setMuted(true)
    view.session.setMuted(false)
    expect(speaker.plays()).toBe(plays)
    expect(made.last()).toMatchObject({ state: 'silent', reason: 'no-picture' })
    view.session.reconnect()
    // An element begins at 0 with each source it is given.
    view.screen.video.currentTime = 0
    await flush()
    await view.drawn()
    await goesOn(2_000)
    expect(made.last()?.state).toBe('heard')
  })

  it('of that right while the element is broken: it is not made again either', async () => {
    const { view, speaker, last } = await begun({ isMuted: false })
    speaker.audio.dispatchEvent(new Event('error'))
    view.session.setQuality('high')
    await flush()
    const refusal = { t: 'refused', stream: 2, command: 'open', reason: 'scope' } as const
    view.hub.last().say({ ...refusal, fallback: false })
    const sources = speaker.sources()
    expect(last()).toMatchObject({ state: 'silent', reason: 'no-picture' })
    // The pause of that failure is over as well: one stream, one start.
    view.session.reconnect()
    view.screen.video.currentTime = 0
    await flush(5_000)
    expect(speaker.sources()).toBe(sources + 1)
  })
})
