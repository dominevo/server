/**
 * A session without pictures: what the hub is asked for, when its sound really comes out, its talk, and
 * how it gets its stream back.
 *
 * Disarm (each was run): `pictures: false` left out of the `open` -> "asks for a stream without
 * pictures"; no look at the features -> "names a hub"; `sounding` told when sound is asked for ->
 * "not when it arrives"; no next attempt after a failure -> "gets its stream back"; the talk given no
 * stream -> "talks"; the sound not closed -> "closing".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SOUND_IDLE_CLOSE_MS } from '../../connection'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { soundRig } from './sound-session-rig'
import { flush, weak } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('what the hub is asked for', () => {
  it('asks for a stream without pictures, muted and with talk', async () => {
    const rig = soundRig()
    rig.session.start()
    await flush()
    expect(rig.opens()).toEqual([
      {
        t: 'open',
        stream: 1,
        camera: 615,
        start: { kind: 'live', intent: 'play' },
        profile: 'low',
        accept: { yes: [], no: [] },
        audio: false,
        talk: true,
        pictures: false,
      },
    ])
    expect(rig.events.state.mock.calls.at(-1)).toEqual([{ state: 'open', audio: true, talk: true }])
    expect(rig.events.sound.mock.calls.at(-1)?.[0]).toMatchObject({ state: 'muted', isThere: true })
    expect(rig.sounding()).toEqual([])
  })

  it('takes the sound from the stream of the camera that it is told', async () => {
    const rig = soundRig({ quality: 'high' })
    rig.session.start()
    await flush()
    expect(rig.opens().map(({ profile }) => profile)).toEqual(['high'])
  })

  it('names a hub that has no stream without pictures, and opens nothing on it', async () => {
    const rig = soundRig({ features: ['auto', 'sound', 'talk'] })
    rig.session.start()
    await flush()
    expect(rig.opens()).toEqual([])
    expect(rig.events.state.mock.calls.at(-1)).toEqual([
      { state: 'error', reason: 'sound-only-unserved', isFinal: true },
    ])
  })

  it('says of a camera without sound that it has none, and can talk to it', async () => {
    const rig = soundRig({ hasSound: false, isMuted: false })
    rig.session.start()
    await rig.goesOn(500)
    expect(rig.events.state.mock.calls.at(-1)).toEqual([
      { state: 'open', audio: false, talk: true },
    ])
    expect(rig.events.sound.mock.calls.at(-1)?.[0]).toMatchObject({
      state: 'silent',
      reason: 'no-track',
    })
    expect(rig.events.talk.mock.calls.at(-1)).toEqual([{ state: 'idle', obstacle: null }])
  })
})

describe('sounding', () => {
  it('is told when the first sound comes out of the element, not when it arrives', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    expect(rig.opens().map(({ audio }) => audio)).toEqual([])
    // It arrives, and the element does not play yet.
    await rig.goesOn(1_000, false)
    expect(rig.opens().map(({ audio }) => audio)).toEqual([true])
    expect(rig.speaker.source()?.buffer?.entries.length).toBeGreaterThan(3)
    expect(rig.sounding()).toEqual([])
    expect(rig.session.isSounding).toBe(false)
    await rig.goesOn(400)
    expect(rig.sounding()).toEqual([true])
    expect(rig.session.isSounding).toBe(true)
    expect(rig.events.sound.mock.calls.at(-1)?.[0]).toMatchObject({ state: 'heard' })
  })

  it('is told once more when nothing comes out any longer, and again when it is back', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(2_000)
    expect(rig.sounding()).toEqual([true])
    rig.isQuiet = true
    await rig.goesOn(2_000)
    expect(rig.sounding()).toEqual([true, false])
    rig.isQuiet = false
    await rig.goesOn(2_000)
    expect(rig.sounding()).toEqual([true, false, true])
  })

  it('stays with what arrived: the element plays each frame once, in its order', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(5_000)
    const entries = rig.speaker.source()?.buffer?.entries ?? []
    const starts = entries.map(({ start }) => Math.round(start))
    expect(starts.length).toBeGreaterThan(60)
    expect(starts).toEqual(starts.map((_, at) => (starts[0] ?? 0) + at * 64))
    // It never started again.
    expect(rig.speaker.sources()).toBe(1)
    expect(rig.events.sound.mock.calls.at(-1)?.[0]).toMatchObject({ state: 'heard' })
  })

  it('ends with the mute at once, and the hub sends no more', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(2_000)
    rig.session.setMuted(true)
    expect(rig.sounding()).toEqual([true, false])
    await rig.goesOn(200)
    expect(rig.hub.last().said('setAudio')).toEqual([{ t: 'setAudio', stream: 1, on: false }])
    rig.session.setMuted(false)
    await rig.goesOn(2_000)
    expect(
      rig.hub
        .last()
        .said('setAudio')
        .map(({ on }) => on),
    ).toEqual([false, true])
    expect(rig.sounding()).toEqual([true, false, true])
  })

  it('talks and plays nothing in a browser without a media source, and says so', async () => {
    const rig = soundRig({ noMediaSource: true, isMuted: false })
    rig.session.start()
    await rig.goesOn(500)
    expect(rig.opens().map(({ audio, talk }) => ({ audio, talk }))).toEqual([
      { audio: false, talk: true },
    ])
    expect(rig.events.sound.mock.calls.at(-1)?.[0]).toMatchObject({
      state: 'silent',
      reason: 'no-media-source',
    })
    expect(rig.sounding()).toEqual([])
  })
})

describe('the talk', () => {
  it('talks on the stream without pictures while its sound is heard', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(1_500)
    rig.session.talk.start()
    await rig.goesOn(1_000)
    expect(rig.events.talk.mock.calls.at(-1)?.[0]).toMatchObject({ state: 'talking' })
    expect(rig.hub.last().said('talk.start')).toMatchObject([{ stream: 1, talkSid: 'sid-1' }])
    expect(rig.hub.last().voice.length).toBeGreaterThan(5)
    expect(rig.session.isSounding).toBe(true)
    rig.session.talk.stop()
    await rig.goesOn(400)
    expect(rig.events.talk.mock.calls.map(([said]) => said.state).slice(-3)).toEqual([
      'starting',
      'talking',
      'ended',
    ])
    expect(rig.microphone.isOpen).toBe(false)
  })

  it('says that a press would do nothing where this person may not talk', async () => {
    const rig = soundRig({ canTalk: false })
    rig.session.start()
    await flush()
    expect(rig.events.state.mock.calls.at(-1)).toEqual([
      { state: 'open', audio: true, talk: false },
    ])
    expect(rig.events.talk.mock.calls.at(-1)).toEqual([{ state: 'idle', obstacle: 'camera' }])
  })
})

describe('a stream that is lost', () => {
  it('gets its stream back on another connection, and sounds again', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(2_000)
    rig.hub.last().drop(1006)
    await rig.goesOn(3_000)
    expect(rig.hub.sockets).toHaveLength(2)
    expect(rig.opens().map(({ audio, pictures }) => ({ audio, pictures }))).toEqual([
      { audio: true, pictures: false },
      { audio: true, pictures: false },
    ])
    expect(rig.events.trouble.mock.calls.map(([said]) => said.reason)).toEqual(['connection-lost'])
    // The sound of the next stream follows within the second that silence takes to be one.
    expect(rig.sounding()).toEqual([true])
    expect(rig.speaker.sources()).toBe(2)
    expect(rig.speaker.source()?.buffer?.entries.length).toBeGreaterThan(20)
    expect(rig.events.sound.mock.calls.at(-1)?.[0]).toMatchObject({ state: 'heard' })
    expect(rig.states().at(-1)).toBe('open')
  })

  it('ends the talk with the connection, and a press talks again on the next', async () => {
    const rig = soundRig()
    rig.session.start()
    await flush()
    rig.session.talk.start()
    await rig.goesOn(1_000)
    rig.talkHub.lost(rig.hub.last())
    rig.hub.last().drop(1006)
    await rig.goesOn(1_000)
    expect(
      rig.events.talk.mock.calls.map(([said]) => said).findLast((one) => one.state === 'ended'),
    ).toMatchObject({ reason: 'connection-lost' })
    expect(rig.microphone.isOpen).toBe(false)
    rig.session.talk.start()
    await rig.goesOn(1_000)
    expect(rig.events.talk.mock.calls.at(-1)?.[0]).toMatchObject({ state: 'talking' })
    expect(rig.hub.last().said('talk.start')).toHaveLength(1)
  })

  it('waits for a hub that is finding out whether the camera has sound, and not for ever', async () => {
    let answers = false
    const rig = soundRig({ onOpen: () => !answers })
    rig.session.start()
    await flush(11_000)
    expect(rig.events.trouble).not.toHaveBeenCalled()
    answers = true
    await flush(1_500)
    expect(rig.events.trouble.mock.calls.map(([said]) => said)).toMatchObject([
      { reason: 'connection-lost', detail: 'no answer' },
    ])
    expect(rig.opens()).toHaveLength(2)
    expect(rig.hub.last().said('close')).toEqual([{ t: 'close', stream: 1 }])
    expect(rig.states().at(-1)).toBe('open')
  })

  it('asks a hub that is full again no sooner than that waits', async () => {
    let refusals = 1
    const rig = soundRig({
      onOpen: ({ stream }, socket) => {
        if (refusals === 0) return false
        refusals -= 1
        socket.say({ t: 'refused', stream, command: 'open', reason: 'capacity', fallback: false })
        return true
      },
    })
    rig.session.start()
    await flush(9_000)
    expect(rig.opens()).toHaveLength(1)
    expect(rig.states().at(-1)).toBe('trying-again')
    await flush(2_000)
    expect(rig.opens()).toHaveLength(2)
    expect(rig.states().at(-1)).toBe('open')
  })

  it('stops at a camera this person may not hear, until it is asked again', async () => {
    let isAllowed = false
    const rig = soundRig({
      isMuted: false,
      onOpen: ({ stream }, socket) => {
        if (isAllowed) return false
        socket.say({ t: 'refused', stream, command: 'open', reason: 'scope', fallback: false })
        return true
      },
    })
    rig.session.start()
    await flush(60_000)
    expect(rig.opens()).toHaveLength(1)
    expect(rig.events.state.mock.calls.at(-1)).toEqual([
      { state: 'error', reason: 'scope', isFinal: true },
    ])
    expect(rig.events.sound.mock.calls.at(-1)?.[0]).toMatchObject({
      state: 'silent',
      reason: 'no-stream',
    })
    isAllowed = true
    rig.session.reconnect()
    await rig.goesOn(2_000)
    expect(rig.states().at(-1)).toBe('open')
    expect(rig.sounding()).toEqual([true])
  })

  it('asks on a new connection for a camera that its old one does not know, at once', async () => {
    let old: FakeSocket | null = null
    const rig = soundRig({
      onOpen: ({ stream }, socket) => {
        if (socket !== old) return false
        const reason = 'not-found'
        socket.say({ t: 'refused', stream, command: 'open', reason, fallback: false })
        return true
      },
    })
    rig.session.start()
    await flush(40_000)
    // Taken away and shared again: this connection will not learn of it.
    old = rig.hub.last()
    rig.session.reconnect()
    await flush(1_000)
    expect(rig.hub.sockets).toHaveLength(2)
    expect(rig.states().at(-1)).toBe('open')
    expect(rig.states()).not.toContain('error')
  })

  it('asks seldom, on new connections, for a camera the hub does not know yet', async () => {
    let knows = false
    const rig = soundRig({
      onOpen: ({ stream }, socket) => {
        if (knows) return false
        const reason = 'not-found'
        socket.say({ t: 'refused', stream, command: 'open', reason, fallback: false })
        return true
      },
    })
    rig.session.start()
    await flush(25_000)
    expect(rig.events.state.mock.calls.at(-1)).toEqual([
      { state: 'error', reason: 'not-found', isFinal: false },
    ])
    expect(rig.opens()).toHaveLength(1)
    await flush(60_000)
    expect(rig.opens().length).toBeGreaterThan(1)
    expect(rig.opens().length).toBeLessThan(5)
    expect(rig.hub.sockets).toHaveLength(rig.opens().length)
    knows = true
    await flush(60_000)
    expect(rig.states().at(-1)).toBe('open')
  })

  it('opens nothing for a page that is away, and is back with it', async () => {
    const rig = soundRig()
    rig.session.start()
    await flush()
    rig.session.hidden()
    rig.hub.last().drop(1006)
    await flush(60_000)
    expect(rig.opens()).toHaveLength(1)
    rig.session.visible()
    await flush(1_000)
    expect(rig.opens()).toHaveLength(2)
    expect(rig.states().at(-1)).toBe('open')
  })
})

describe('closing', () => {
  it('leaves nothing behind when the page closes it as it hears of the start', async () => {
    const rig = soundRig({ isMuted: false })
    rig.events.state.mockImplementationOnce(() => rig.session.close())
    rig.session.start()
    await flush()
    rig.link.close()
    expect(rig.speaker.sources()).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('closes its stream, gives the microphone back, and says that nothing sounds', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(2_000)
    rig.session.talk.start()
    await rig.goesOn(1_000)
    rig.session.close()
    await flush()
    expect(rig.hub.last().said('close')).toEqual([{ t: 'close', stream: 1 }])
    expect(rig.microphone.isOpen).toBe(false)
    expect(rig.sounding()).toEqual([true, false])
    expect(rig.events.sound.mock.calls.at(-1)?.[0]).toMatchObject({ state: 'ended' })
    expect(
      rig.events.talk.mock.calls.map(([said]) => said).findLast((one) => one.state === 'ended'),
    ).toMatchObject({ reason: 'view-closed' })
    const told = rig.events.state.mock.calls.length
    rig.session.reconnect()
    await flush(5_000)
    expect(rig.events.state.mock.calls).toHaveLength(told)
    expect(rig.opens()).toHaveLength(1)
  })
})

describe('on a page with a connection for sound alone', () => {
  const soundOpens = (rig: ReturnType<typeof soundRig>) =>
    rig.hub.sockets.map((socket) => socket.said('open').length)

  it('has its stream there once sound was seen to arrive late, and is back without a word when it ends', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(1_000)
    expect(soundOpens(rig)).toEqual([1])
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(1_000)
    expect(soundOpens(rig)).toEqual([1, 1])
    expect(rig.hub.sockets[0]?.said('close')).toHaveLength(1)
    expect(rig.hub.sockets[1]?.said('open')[0]).toMatchObject({ pictures: false, audio: true })
    await rig.goesOn(1_000)
    expect(rig.session.isSounding).toBe(true)
    const told = rig.states().length
    rig.hub.sockets[1]?.drop(1006)
    await rig.goesOn(2_000)
    // The connection of the page carries it again, and it is not made anew by itself.
    expect(soundOpens(rig)).toEqual([2, 1])
    expect(rig.hub.sockets).toHaveLength(2)
    expect(rig.session.isSounding).toBe(true)
    expect(rig.events.trouble).not.toHaveBeenCalled()
    expect(rig.states().slice(told)).toEqual(['open'])
  })

  it('stays on the connection of the page while it is muted, moves with the first sound, and stays there muted', async () => {
    const rig = soundRig()
    rig.session.start()
    await rig.goesOn(500)
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(1_000)
    expect(rig.hub.sockets).toHaveLength(1)
    rig.session.setMuted(false)
    await rig.goesOn(1_000)
    expect(soundOpens(rig)).toEqual([1, 1])
    // Muted again: the hub is told to send none, and no stream is opened or closed for it.
    rig.session.setMuted(true)
    await rig.goesOn(1_000)
    expect(soundOpens(rig)).toEqual([1, 1])
    expect(rig.hub.sockets[1]?.said('close')).toHaveLength(0)
    expect(rig.hub.sockets[1]?.said('setAudio').at(-1)).toMatchObject({ on: false })
    rig.session.setMuted(false)
    await rig.goesOn(1_000)
    expect(soundOpens(rig)).toEqual([1, 1])
    expect(rig.session.isSounding).toBe(true)
  })

  it('opens the new stream before it closes the old one, and keeps the old one when there is no new', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(1_000)
    const states = rig.states().length
    // The hub answers the second connection late: the first stream plays on meanwhile.
    rig.holdsBack = true
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(2_000)
    expect(rig.hub.sockets).toHaveLength(2)
    expect(rig.hub.sockets[0]?.said('close')).toHaveLength(0)
    expect(rig.session.isSounding).toBe(true)
    expect(rig.sounding()).toEqual([true])
    rig.holdsBack = false
    rig.answersHeld()
    await rig.goesOn(1_000)
    expect(rig.hub.sockets[0]?.said('close')).toHaveLength(1)
    expect(rig.session.isSounding).toBe(true)
    expect(rig.events.trouble).not.toHaveBeenCalled()
    expect(rig.states().slice(states)).toEqual(['open'])
  })

  it('comes back to the connection for sound after the page moved to another address', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(1_000)
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(1_000)
    expect(soundOpens(rig)).toEqual([1, 1])
    rig.link.moveTo('https://other.example')
    await rig.goesOn(2_000)
    // At the new address nothing was seen yet: one connection, and its stream on it.
    expect(rig.hub.sockets.filter((socket) => socket.closedWith === null)).toHaveLength(1)
    expect(rig.session.isSounding).toBe(true)
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(2_000)
    expect(rig.hub.sockets.filter((socket) => socket.closedWith === null)).toHaveLength(2)
    expect(rig.hub.sockets.at(-1)?.said('open')).toHaveLength(1)
    expect(rig.events.trouble).not.toHaveBeenCalled()
  })

  it('is on the connection for sound again after the page was hidden for long', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(1_000)
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(1_000)
    expect(soundOpens(rig)).toEqual([1, 1])
    rig.session.hidden()
    rig.link.close()
    await rig.goesOn(5_000)
    rig.session.visible()
    await rig.goesOn(3_000)
    const open = rig.hub.sockets.filter((socket) => socket.closedWith === null)
    expect(open).toHaveLength(2)
    expect(open.at(-1)?.said('open')[0]).toMatchObject({ pictures: false, audio: true })
    expect(rig.session.isSounding).toBe(true)
  })

  it('stays where it is when the hub refuses its camera there, and does not ask there again', async () => {
    const rig = soundRig({
      isMuted: false,
      onOpen: (open, socket) => {
        if (socket !== rig.hub.sockets[1]) return false
        const refusal = { command: 'open', reason: 'source-unavailable', fallback: false } as const
        socket.say({ t: 'refused', stream: open.stream, ...refusal })
        return true
      },
    })
    rig.session.start()
    await rig.goesOn(1_000)
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(2_000)
    expect(soundOpens(rig)).toEqual([1, 1])
    expect(rig.session.isSounding).toBe(true)
    // Whatever makes it look again at where it belongs: it does not ask there a second time.
    rig.session.setMuted(true)
    rig.session.setMuted(false)
    rig.session.talk.start()
    await rig.goesOn(1_000)
    rig.session.talk.stop()
    await rig.goesOn(5_000)
    expect(soundOpens(rig)).toEqual([1, 1])
    expect(rig.hub.sockets[0]?.said('close')).toHaveLength(0)
    expect(rig.events.trouble).not.toHaveBeenCalled()
  })

  /** The element runs fast: a sound that is steered is slowed, one that is not plays on as it is. */
  const isSteered = async (rig: ReturnType<typeof soundRig>): Promise<boolean> => {
    rig.speaker.speed = 1.1
    const rates: number[] = []
    for (let step = 0; step < 50; step += 1) {
      await rig.goesOn(100)
      rates.push(rig.speaker.audio.playbackRate)
    }
    return rates.some((rate) => rate < 1)
  }

  it('keeps steering the old sound when a talk is pressed while it moves', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(1_000)
    rig.holdsBack = true
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(500)
    rig.session.talk.start()
    await rig.goesOn(500)
    rig.holdsBack = false
    rig.answersHeld()
    await rig.goesOn(1_000)
    expect(rig.hub.sockets[0]?.said('close')).toHaveLength(0)
    expect(await isSteered(rig)).toBe(true)
  })

  it('keeps steering the old sound when the stream it moves to fails', async () => {
    const rig = soundRig({
      isMuted: false,
      onOpen: ({ stream }, socket) => {
        if (socket !== rig.hub.sockets[1]) return false
        const refusal = { command: 'open', reason: 'source-unavailable', fallback: false } as const
        socket.say({ t: 'refused', stream, ...refusal })
        return true
      },
    })
    rig.session.start()
    await rig.goesOn(1_000)
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(1_000)
    expect(soundOpens(rig)).toEqual([1, 1])
    expect(await isSteered(rig)).toBe(true)
  })

  it.each([
    [
      'the hub refuses this person',
      { t: 'refused', command: 'open', reason: 'scope', fallback: false },
    ],
    ['the hub ends the stream', { t: 'ended', reason: 'closed', fallback: false }],
  ] as const)('reports nothing open from a move after %s', async (_name, word) => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(1_000)
    rig.holdsBack = true
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(500)
    expect(rig.hub.sockets).toHaveLength(2)
    const told = rig.states().length
    rig.hub.sockets[0]?.say({ ...word, stream: 1 })
    rig.answersHeld()
    await flush()
    expect(rig.hub.sockets[1]?.said('close')).toHaveLength(1)
    expect(rig.states().slice(told)).not.toContain('open')
  })

  it('finds a connection for sound that answers nothing when a person asks again', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(1_000)
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(1_000)
    const [, forSound] = rig.hub.sockets
    if (forSound === undefined) throw new Error('no connection for sound')
    rig.deaf.add(forSound)
    rig.session.reconnect()
    await rig.goesOn(2_500)
    expect(forSound.closedWith).not.toBeNull()
    expect(rig.session.isSounding).toBe(true)
  })

  it('lets the connection for sound go a while after it is muted, and takes it again', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(1_000)
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(1_000)
    rig.session.setMuted(true)
    await rig.goesOn(SOUND_IDLE_CLOSE_MS - 2_000)
    expect(rig.hub.sockets[1]?.closedWith).toBeNull()
    await rig.goesOn(4_000)
    expect(rig.hub.sockets[1]?.closedWith).not.toBeNull()
    expect(rig.hub.sockets[0]?.closedWith).toBeNull()
    rig.session.setMuted(false)
    await rig.goesOn(2_000)
    expect(rig.hub.sockets).toHaveLength(3)
    expect(rig.hub.sockets[2]?.said('open')).toHaveLength(1)
    expect(rig.session.isSounding).toBe(true)
    expect(rig.events.trouble).not.toHaveBeenCalled()
  })

  it('lets it go when the page was away as the mute grew long, and is back', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(1_000)
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(1_000)
    rig.session.setMuted(true)
    await rig.goesOn(SOUND_IDLE_CLOSE_MS - 2_000)
    rig.session.hidden()
    await rig.goesOn(4_000)
    // A page that is away moves nothing.
    expect(rig.hub.sockets[1]?.closedWith).toBeNull()
    rig.session.visible()
    await rig.goesOn(2_000)
    expect(rig.hub.sockets[1]?.closedWith).not.toBeNull()
    expect(rig.hub.sockets[0]?.closedWith).toBeNull()
    expect(rig.hub.sockets[0]?.said('open')).toHaveLength(2)
    expect(rig.events.trouble).not.toHaveBeenCalled()
  })

  it('keeps a running talk on its connection through a long mute', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(1_000)
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(1_000)
    rig.session.talk.start()
    await rig.goesOn(500)
    rig.session.setMuted(true)
    await rig.goesOn(SOUND_IDLE_CLOSE_MS + 5_000)
    expect(rig.hub.sockets[1]?.closedWith).toBeNull()
    expect(rig.hub.sockets[1]?.said('close')).toHaveLength(0)
    rig.session.talk.stop()
    await rig.goesOn(2_000)
    expect(rig.hub.sockets[1]?.closedWith).not.toBeNull()
  })

  it('closes only its stream when the hub is full for it on the connection for sound', async () => {
    const rig = soundRig({
      isMuted: false,
      onOpen: ({ stream }, socket) => {
        if (socket !== rig.hub.sockets[1]) return false
        const refusal = { command: 'open', reason: 'busy', fallback: false } as const
        socket.say({ t: 'refused', stream, ...refusal })
        return true
      },
    })
    rig.session.start()
    await rig.goesOn(1_000)
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(2_000)
    expect(soundOpens(rig)).toEqual([1, 1])
    expect(rig.hub.sockets[1]?.said('close')).toHaveLength(1)
    expect(rig.hub.sockets[1]?.closedWith).toBeNull()
    expect(rig.session.isSounding).toBe(true)
    expect(rig.events.trouble).not.toHaveBeenCalled()
  })

  it('is not moved under a person who talks', async () => {
    const rig = soundRig({ isMuted: false })
    rig.session.start()
    await rig.goesOn(500)
    rig.session.talk.start()
    await rig.goesOn(500)
    await weak(rig.link, (ms) => rig.goesOn(ms))
    await rig.goesOn(1_000)
    expect(rig.hub.sockets).toHaveLength(1)
    // The talk is over: now it moves.
    rig.session.talk.stop()
    await rig.goesOn(2_000)
    expect(soundOpens(rig)).toEqual([1, 1])
  })
})
