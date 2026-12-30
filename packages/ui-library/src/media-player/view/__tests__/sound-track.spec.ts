/** A track of the sound for who records the picture: what the hub is asked, and what a person hears. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AAC_16K, type FakeSocket } from '../../connection/__tests__/fake-hub'
import { FakeStudio } from '../../sink/__tests__/fake-studio'
import { fakeSpeaker, type FakeSpeaker } from '../../sink/__tests__/fake-speaker'
import type { LentSound, SoundTrackNews } from '../sound-track-news'
import { accepts, delivers, flush, type Rig, rig, type RigOptions } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const FRAME_MS = 64
const STEP_MS = 40

interface Studio {
  readonly view: Rig
  readonly speaker: FakeSpeaker
  readonly studio: FakeStudio
  readonly made: () => number
  readonly goesOn: (ms: number) => Promise<void>
  /** `setAudio` of the newest connection. */
  readonly asked: () => readonly boolean[]
  readonly isInTrack: () => boolean
  readonly news: SoundTrackNews[]
  /** Fails the test when the view has none to lend. */
  readonly borrows: (news?: SoundTrackNews[]) => LentSound
}

interface StudioOptions extends RigOptions {
  readonly hasSound?: boolean
  readonly mayRun?: boolean
}

function studioOf({ hasSound = true, mayRun = true, ...options }: StudioOptions = {}): Studio {
  const speaker = fakeSpeaker()
  const studio = new FakeStudio({ mayRun })
  let contexts = 0
  const sent = new Map<FakeSocket, Map<number, boolean>>()
  const starts = (socket: FakeSocket, stream: number, on: boolean): void => {
    const streams = sent.get(socket) ?? new Map<number, boolean>()
    sent.set(socket, streams)
    if ((streams.get(stream) ?? false) === on) return
    streams.set(stream, on)
    socket.say({ t: 'audio', stream, on, reason: on ? null : 'not-asked' })
    if (on) socket.soundConfig(stream)
  }
  const view = rig({
    speaker,
    features: () => ['sound'],
    makeSoundContext: () => {
      contexts += 1
      return studio
    },
    onOpen: (open, socket) => {
      accepts(open, socket, { audio: hasSound })
      delivers(socket, open.stream)
      if (hasSound) starts(socket, open.stream, open.audio)
    },
    onCommand: (message, socket) => {
      if (message.t === 'setAudio') starts(socket, message.stream, message.on)
    },
    ...options,
  })
  const at = new Map<FakeSocket, number>()
  const goesOn = async (ms: number): Promise<void> => {
    for (let passed = 0; passed < ms; passed += STEP_MS) {
      const socket = view.hub.last()
      const now = (at.get(socket) ?? 80) + STEP_MS
      at.set(socket, now)
      for (const stream of view.openStreams()) {
        socket.picture(stream, now)
        const frame = Math.floor(now / FRAME_MS)
        const isDue = frame !== Math.floor((now - STEP_MS) / FRAME_MS)
        if (isDue && sent.get(socket)?.get(stream) === true) socket.sound(stream, frame * FRAME_MS)
      }
      studio.passes(STEP_MS)
      await flush(STEP_MS)
      const { video } = view.screen
      view.screen.draw(video.currentTime + (STEP_MS * video.playbackRate) / 1000)
      speaker.passes(STEP_MS)
    }
  }
  const news: SoundTrackNews[] = []
  return {
    ...{ view, speaker, studio, goesOn, news },
    made: () => contexts,
    asked: () =>
      view.hub
        .last()
        .said('setAudio')
        .map(({ on }) => on),
    isInTrack: () => studio.heardAt(studio.currentTime).length > 0,
    borrows: (told = news) => {
      const lent = view.session.askForSoundTrack((one) => void told.push(one))
      if (!lent.ok) throw new Error(lent.reason)
      return lent
    },
  }
}

const begun = async (options: StudioOptions = {}): Promise<Studio> => {
  const made = studioOf(options)
  made.view.session.start()
  await made.view.drawn()
  await made.goesOn(1_000)
  return made
}

const sounds = (made: Studio): readonly string[] =>
  made.view.events.sound.mock.calls.map(([{ state }]) => state)

describe('a view that nobody asks for a track', () => {
  it('makes no audio context, and asks the hub what it always did', async () => {
    const made = await begun()
    made.view.session.setMuted(false)
    await made.goesOn(1_000)
    made.view.session.setMuted(true)
    await made.goesOn(200)
    expect(made.made()).toBe(0)
    expect(made.asked()).toEqual([true, false])
  })
})

describe('a track of a muted view', () => {
  it('has the sound in it, and a person hears nothing', async () => {
    const made = await begun()
    const { track } = made.borrows()
    await made.goesOn(2_000)
    expect(made.asked()).toEqual([true])
    expect(made.isInTrack()).toBe(true)
    expect(made.news).toEqual([{ kind: 'silent', reason: 'waiting' }, { kind: 'sounding' }])
    expect(track.readyState).toBe('live')
    expect(made.speaker.plays()).toBe(0)
    expect(new Set(sounds(made))).toEqual(new Set(['muted']))
  })

  it('given back is over, and so is the sound of the hub', async () => {
    const made = await begun()
    const lent = made.borrows()
    await made.goesOn(1_000)
    lent.giveBack()
    lent.giveBack()
    expect(lent.track.readyState).toBe('ended')
    expect(made.studio.state).toBe('closed')
    await made.goesOn(1_000)
    expect(made.asked()).toEqual([true, false])
    expect(made.isInTrack()).toBe(false)
    expect(made.news.at(-1)).toEqual({ kind: 'sounding' })
  })
})

describe('mute, while there is a track', () => {
  it('goes on and off for the person, and neither the hub nor the track hears of it', async () => {
    const made = await begun()
    made.borrows()
    await made.goesOn(1_000)
    made.view.session.setMuted(false)
    await made.goesOn(1_500)
    expect(sounds(made).at(-1)).toBe('heard')
    expect(made.isInTrack()).toBe(true)
    made.view.session.setMuted(true)
    expect(made.speaker.source()).toBeNull()
    await made.goesOn(500)
    expect(made.isInTrack()).toBe(true)
    expect(made.asked()).toEqual([true])
    expect(made.news.filter(({ kind }) => kind === 'silent')).toHaveLength(1)
  })

  it('a track of a view that is heard does not start its sound anew', async () => {
    const made = await begun({ isMuted: false })
    const sources = made.speaker.sources()
    const lent = made.borrows()
    await made.goesOn(1_000)
    expect(made.isInTrack()).toBe(true)
    lent.giveBack()
    await made.goesOn(1_000)
    expect(made.speaker.sources()).toBe(sources)
    expect(made.asked()).toEqual([])
    expect(sounds(made).at(-1)).toBe('heard')
  })

  it('a speaker that broke does not silence the track', async () => {
    const made = await begun({ isMuted: false })
    made.borrows()
    await made.goesOn(1_000)
    made.speaker.audio.dispatchEvent(new Event('error'))
    await made.goesOn(400)
    expect(made.asked()).toEqual([])
    expect(made.isInTrack()).toBe(true)
  })
})

describe('two who ask', () => {
  it('have a track each: neither ends that of the other', async () => {
    const made = await begun()
    const [first, second] = [made.borrows([]), made.borrows()]
    expect(made.made()).toBe(1)
    expect(first.track).not.toBe(second.track)
    await made.goesOn(1_000)
    first.giveBack()
    await made.goesOn(1_000)
    expect(second.track.readyState).toBe('live')
    expect(made.isInTrack()).toBe(true)
    expect(made.asked()).toEqual([true])
    second.giveBack()
    await made.goesOn(40)
    expect(made.asked()).toEqual([true, false])
  })
})

describe('the same track', () => {
  it('lives through a lost connection, silent meanwhile', async () => {
    const made = await begun()
    const { track } = made.borrows()
    await made.goesOn(1_000)
    made.view.hub.last().drop(1006)
    await flush(5_000)
    await made.view.drawn()
    await made.goesOn(1_500)
    expect(made.view.hub.sockets.length).toBeGreaterThan(1)
    expect(made.view.opens().at(-1)?.audio).toBe(true)
    expect(track.readyState).toBe('live')
    expect(made.isInTrack()).toBe(true)
    expect(made.news.at(-1)).toEqual({ kind: 'sounding' })
    expect(made.news.some(({ kind }) => kind === 'ended')).toBe(false)
  })

  it('lives through another quality', async () => {
    const made = await begun()
    const { track } = made.borrows()
    await made.goesOn(1_000)
    made.view.session.setQuality('high')
    await made.goesOn(3_000)
    expect(made.view.opens().at(-1)).toMatchObject({ profile: 'high', audio: true })
    expect(track.readyState).toBe('live')
    expect(made.isInTrack()).toBe(true)
  })

  it('ends with the view, which says so once and last', async () => {
    const made = await begun()
    const { track, giveBack } = made.borrows()
    await made.goesOn(1_000)
    made.view.session.close()
    giveBack()
    expect(track.readyState).toBe('ended')
    expect(made.news.at(-1)).toEqual({ kind: 'ended', reason: 'view-closed' })
    expect(made.studio.state).toBe('closed')
    expect(made.view.session.soundTrackOutlook).toBe('view-closed')
    expect(made.view.session.askForSoundTrack(() => undefined)).toEqual({
      ok: false,
      reason: 'view-closed',
    })
  })
})

describe('a browser that wants a touch', () => {
  it('is said, and the next touch is used', async () => {
    const made = await begun({ mayRun: false })
    made.borrows()
    await made.goesOn(1_000)
    expect(made.news.at(-1)).toEqual({ kind: 'blocked' })
    made.studio.mayRun = true
    document.dispatchEvent(new Event('click'))
    await made.goesOn(1_000)
    expect(made.news.at(-1)).toEqual({ kind: 'sounding' })
    expect(made.isInTrack()).toBe(true)
  })

  it('and stops the sound later starts it when the page is back', async () => {
    const made = await begun()
    made.borrows()
    await made.goesOn(1_000)
    made.studio.is('interrupted')
    await made.goesOn(200)
    expect(made.news.at(-1)).toEqual({ kind: 'silent', reason: 'waiting' })
    document.dispatchEvent(new Event('visibilitychange'))
    await made.goesOn(1_000)
    expect(made.isInTrack()).toBe(true)
  })

  it('has given up the context: the track is over', async () => {
    const made = await begun()
    const { track } = made.borrows()
    await made.goesOn(1_000)
    made.studio.is('closed')
    expect(track.readyState).toBe('ended')
    expect(made.news.at(-1)).toEqual({ kind: 'ended', reason: 'browser' })
    await made.goesOn(40)
    expect(made.asked()).toEqual([true, false])
  })
})

describe('what is said beforehand', () => {
  const outlook = async (options: StudioOptions): Promise<string> =>
    (await begun(options)).view.session.soundTrackOutlook

  it('possible, or why not', async () => {
    expect(studioOf().view.session.soundTrackOutlook).toBe('not-known')
    expect(await outlook({})).toBe('possible')
    expect(await outlook({ hasSound: false })).toBe('no-track')
    expect(await outlook({ features: () => ['recorded'] })).toBe('not-served')
    expect(await outlook({ canPlay: (mime) => !mime.startsWith('audio') })).toBe('codec')
  })

  it('a browser without audio contexts: known when it is asked, and nothing is asked of the hub', async () => {
    const made = await begun({ makeSoundContext: () => null })
    expect(made.view.session.askForSoundTrack(() => undefined)).toEqual({
      ok: false,
      reason: 'browser',
    })
    expect(made.view.session.soundTrackOutlook).toBe('browser')
    expect(made.asked()).toEqual([])
  })

  it('the hub refuses: no right to hear it', async () => {
    const made = await begun({ onCommand: () => undefined })
    made.borrows()
    await made.goesOn(100)
    const refused = { command: 'setAudio', reason: 'not-found', fallback: false } as const
    made.view.hub.last().say({ t: 'refused', stream: 1, ...refused })
    await flush()
    expect(made.news.at(-1)).toEqual({ kind: 'silent', reason: 'no-right' })
    expect(made.view.session.soundTrackOutlook).toBe('no-right')
    expect(made.view.openStreams()).toEqual([1])
  })

  it('sound of a kind that cannot be decoded is told, and is no other track', async () => {
    const made = await begun()
    const { track } = made.borrows()
    await made.goesOn(200)
    made.view.hub.last().soundConfig(1, { ...AAC_16K, specificConfig: Uint8Array.of(0x14, 0x0c) })
    await made.goesOn(500)
    expect(made.news.at(-1)).toEqual({ kind: 'silent', reason: 'codec' })
    made.view.hub.last().soundConfig(1)
    await made.goesOn(1_000)
    expect(made.news.at(-1)).toEqual({ kind: 'sounding' })
    expect(track.readyState).toBe('live')
  })
})
