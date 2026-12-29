/** The sound of a whole view: what the hub is asked for, and what the owner hears of it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { fakeSpeaker, type FakeSpeaker } from '../../sink/__tests__/fake-speaker'
import type { SoundNews } from '../sound-news'
import { accepts, delivers, flush, type Rig, rig, type RigOptions } from './view-rig'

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

/** A camera with sound; the hub sends it only while it was asked for. */
function listening(options: RigOptions = {}): Listening {
  const speaker = fakeSpeaker()
  const isSent = new Map<FakeSocket, Map<number, boolean>>()
  const sent = (socket: FakeSocket): Map<number, boolean> => {
    const known = isSent.get(socket) ?? new Map<number, boolean>()
    isSent.set(socket, known)
    return known
  }
  const starts = (socket: FakeSocket, stream: number, on: boolean): void => {
    if ((sent(socket).get(stream) ?? false) === on) return
    sent(socket).set(stream, on)
    socket.say({ t: 'audio', stream, on, reason: on ? null : 'not-asked' })
    if (on) socket.soundConfig(stream)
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
  const pictures = 40
  const goesOn = async (ms: number): Promise<void> => {
    for (let passed = 0; passed < ms; passed += pictures) {
      const socket = view.hub.last()
      const asked = socket.said('setAudio')
      at += pictures
      for (const stream of view.openStreams()) {
        const on = asked.findLast((one) => one.stream === stream)?.on
        if (on !== undefined) starts(socket, stream, on)
        socket.picture(stream, at)
        const isDue = Math.floor(at / FRAME_MS) !== Math.floor((at - pictures) / FRAME_MS)
        const frame = Math.floor(at / FRAME_MS) * FRAME_MS
        if (isDue && sent(socket).get(stream) === true) socket.sound(stream, frame)
      }
      await flush(pictures)
      const { video } = view.screen
      view.screen.draw(video.currentTime + pictures / 1000)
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

const begun = async (options: RigOptions = {}): Promise<Listening> => {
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

  it('because the device cannot decode it: that is not tried again', async () => {
    const made = await begun({ isMuted: false, canPlay: (mime) => !mime.startsWith('audio') })
    expect(made.last()).toMatchObject({ state: 'failed', reason: 'codec' })
    await made.goesOn(40_000)
    expect(made.states().filter((state) => state === 'failed')).toHaveLength(1)
    expect(made.said()).toEqual([false])
    expect(made.view.events.trouble).not.toHaveBeenCalled()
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

  it('of the right to see the camera: what was sent already is not heard any more', async () => {
    const { view, speaker, goesOn } = await begun({ isMuted: false })
    const before = speaker.source()
    const socket = view.hub.last()
    view.session.setQuality('high')
    await flush()
    socket.say({ t: 'refused', stream: 2, command: 'open', reason: 'scope', fallback: false })
    expect(speaker.source()).not.toBe(before)
    await goesOn(200)
    expect(speaker.audio.currentTime).toBe(0)
  })
})
