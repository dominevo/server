/** A track of the sound for who records the picture: what the hub is asked, and what a person hears. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AAC_16K } from '../../connection/__tests__/fake-hub'
import { begun, type Studio, studioOf, type StudioOptions } from './sound-track-rig'
import { flush } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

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
    // Else what it was given back for goes on until the last one is.
    expect(made.studio.isConnected(first.track)).toBe(false)
    expect(made.studio.isConnected(second.track)).toBe(true)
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
