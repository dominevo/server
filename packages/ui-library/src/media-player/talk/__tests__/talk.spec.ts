/**
 * Talking through a camera, on the stream of its live picture.
 *
 * Disarm (each was run): `before` not awaited -> "a press right after"; no busy retry -> "lets go";
 * `mayGo` always true -> "a link that stands"; the sample time left out of `sends` -> "says when"; the first
 * renewal timed from `talk.start` -> "took long to open"; `busyUntil` without `unansweredSince` -> "our own
 * opening"; `isUnheard` not asked -> "the link is dead"; no look at `attempt` in `changed` -> "the page answers".
 */
import type { MediaRefusalWord } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flush } from '../../view/__tests__/view-rig'
import type { TalkEnd, TalkRefusal } from '../talk-news'
import type { TalkSessionAnswer } from '../talk-request'
import { goes, shown, talking, talkRig, type TalkRig } from './talk-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const voiceOf = ({ view }: TalkRig) => view.hub.last().voice
const states = (talk: TalkRig) => talk.news().map(({ state }) => state)

describe('whether a press would talk', () => {
  it('asks the hub, and says so when the camera is open', async () => {
    const talk = await shown(talkRig())
    expect(talk.view.opens()[0]).toMatchObject({ talk: true })
    expect(talk.news()).toEqual([
      { state: 'idle', obstacle: 'not-open' },
      { state: 'idle', obstacle: null },
    ])
  })

  it('says no more than the hub does of a camera that cannot be talked to', async () => {
    const talk = await shown(talkRig({ canTalk: false }))
    expect(talk.last()).toEqual({ state: 'idle', obstacle: 'camera' })
    talk.view.session.talk.start()
    expect(talk.last()).toMatchObject({ state: 'refused', reason: 'not-possible' })
    expect(talk.microphone.opened).toBe(0)
  })

  it('asks an older hub for nothing', async () => {
    const talk = await shown(talkRig({ features: () => ['sound'] }))
    expect(talk.view.opens()[0]).toMatchObject({ talk: false })
    expect(talk.last()).toEqual({ state: 'idle', obstacle: 'hub' })
  })

  it('has no microphone on a page that is not secure, unless the page gives one', async () => {
    const { hub } = talkRig()
    const talk = await shown(talkRig({ talk: { askForSession: hub.ask } }))
    expect(talk.last()).toEqual({ state: 'idle', obstacle: 'no-microphone-access' })
  })

  it('not in a recording, and again when the live picture is back', async () => {
    const talk = await shown(
      talkRig({
        onCommand: (message, socket) => {
          if (message.t !== 'goLive') return
          const { stream, cmd } = message
          const from = { source: 'live', atMs: 1_000, rate: 1, ptsBase: 0 } as const
          socket.say({ t: 'run', stream, run: 2, cmd, ...from })
          socket.say({ t: 'state', stream, state: 'live' })
          socket.config(stream, undefined, 1, 2)
          for (const at of [0, 40, 80]) {
            socket.picture(stream, at, { keyframe: at === 0 }, 8, 2)
          }
        },
      }),
    )
    talk.view.session.timeline.seek(5)
    expect(talk.last()).toEqual({ state: 'idle', obstacle: 'recording' })
    talk.view.session.timeline.goLive()
    await talk.view.drawn()
    await talk.view.drawn()
    expect(talk.last()).toEqual({ state: 'idle', obstacle: null })
  })

  it('a page that does not ask hears nothing of it', async () => {
    const talk = await shown(talkRig({ talk: undefined }))
    expect(talk.view.opens()[0]).toMatchObject({ talk: false })
    talk.view.session.talk.start()
    expect(talk.news()).toEqual([])
  })
})

describe('a talk', () => {
  it('takes the microphone in the press, then the session, then says that it talks', async () => {
    const talk = await shown(talkRig())
    talk.view.session.talk.start()
    expect(talk.microphone.opened).toBe(1)
    expect(talk.last()).toEqual({ state: 'starting', obstacle: null })
    await flush(99)
    expect(talk.hub.requests).toEqual([])
    await flush(1)
    expect(talk.hub.requests).toEqual([null])
    await flush(75)
    expect(talk.view.hub.last().said('talk.start')).toEqual([
      { t: 'talk.start', stream: 1, talkSid: 'sid-1' },
    ])
    expect(talk.last()).toEqual({ state: 'talking', obstacle: null })
  })

  it('sends 25 frames a second, numbered, and says when each was spoken', async () => {
    const talk = await talking(talkRig())
    await goes(talk, 9_000)
    const voice = voiceOf(talk)
    expect(voice.map(({ header }) => header.seq)).toEqual(voice.map((_, n) => n))
    expect(voice.every(({ payload }) => payload.byteLength === 320)).toBe(true)
    const times = voice.map(({ header }) => header.timeMs)
    expect(times.slice(1).every((time, n) => time - (times[n] ?? 0) === 40)).toBe(true)
    // The first is whole 40 ms after `talk.started`, which came 20 ms after `talk.start`.
    expect(times[0]).toBeGreaterThanOrEqual(60)
    expect(times[0]).toBeLessThanOrEqual(75)
    expect(voice.length).toBeGreaterThan(240)
    talk.view.session.talk.stop()
    expect(talk.last()).toMatchObject({
      state: 'ended',
      reason: 'released',
      report: { camera: 615, startedAfterMs: 170, sent: voice.length, dropped: 0, detail: null },
    })
  })

  it('says of what was spoken while the page was busy that it is old', async () => {
    const talk = await talking(talkRig())
    talk.microphone.isMute = true
    await goes(talk, 400)
    const before = voiceOf(talk).length
    // All of it at once, as after a long task.
    for (let n = 0; n < 40; n += 1) talk.microphone.hums(10)
    await flush()
    const times = voiceOf(talk).map(({ header }) => header.timeMs)
    expect(voiceOf(talk).length - before).toBe(10)
    expect((times.at(-1) ?? 0) - (times[before] ?? 0)).toBeGreaterThanOrEqual(355)
  })

  it('on a link that stands it drops what cannot go, and goes on when it is back', async () => {
    const talk = await talking(talkRig())
    talk.hub.confirms = false
    const before = voiceOf(talk).length
    await goes(talk, 4_000)
    // One second of voice, and a question a second.
    expect(voiceOf(talk).length - before).toBeLessThanOrEqual(30)
    talk.hub.confirms = true
    await goes(talk, 3_000)
    const sent = voiceOf(talk).length
    await goes(talk, 1_000)
    expect(voiceOf(talk).length - sent).toBe(25)
    talk.view.hub.last().waitingBytes = 100_000
    await goes(talk, 400)
    expect(voiceOf(talk).length - sent).toBe(25)
    talk.view.session.talk.stop()
    const end = talk.last()
    expect(end?.state === 'ended' && end.report.dropped).toBeGreaterThan(70)
  })

  it('repeats its request every 15 s, for as long as it lasts', async () => {
    const talk = await talking(talkRig())
    await goes(talk, 60_000)
    expect(talk.hub.requests).toEqual([null, 'sid-1', 'sid-1', 'sid-1', 'sid-1'])
    expect(talk.last()?.state).toBe('talking')
    talk.view.session.talk.stop()
    await goes(talk, 60_000)
    expect(talk.hub.requests).toHaveLength(5)
  })

  it('goes on when one of these requests did not get through', async () => {
    const talk = await talking(talkRig())
    talk.hub.answers.push({ ok: false, status: null, reason: null, retryAfterS: null })
    await goes(talk, 40_000)
    expect(talk.last()?.state).toBe('talking')
  })

  it('goes on when the camera took long to open and the first of them did not get through', async () => {
    const talk = await shown(talkRig())
    // The longest the hub takes; it counts from when it was asked.
    talk.times.requestMs = 15_000
    talk.view.session.talk.start()
    await goes(talk, 200)
    talk.times.requestMs = 50
    talk.hub.answers.push('lost')
    await goes(talk, 45_000)
    expect(talk.last()?.state).toBe('talking')
    expect(talk.hub.endings).toEqual([])
  })

  it('ends when nothing of the voice is confirmed for 5 s: the link is dead', async () => {
    const talk = await talking(talkRig())
    talk.hub.confirms = false
    await goes(talk, 4_500)
    expect(talk.last()?.state).toBe('talking')
    await goes(talk, 1_000)
    expect(talk.last()).toMatchObject({ state: 'ended', reason: 'connection-lost' })
    expect(talk.microphone.isOpen).toBe(false)
  })

  it('also when the browser cannot get rid of it', async () => {
    const talk = await talking(talkRig())
    talk.hub.confirms = false
    talk.view.hub.last().waitingBytes = 100_000
    // The hub hears nothing and ends it too, but its word does not come through.
    clearTimeout(talk.hub.session?.idle)
    await goes(talk, 5_500)
    expect(talk.last()).toMatchObject({ state: 'ended', reason: 'connection-lost' })
  })

  it('goes on over a link that is only slow', async () => {
    const talk = await shown(talkRig())
    talk.times.ackMs = 4_000
    talk.view.session.talk.start()
    await goes(talk, 25_000)
    expect(talk.last()?.state).toBe('talking')
  })

  it.each([
    [410, 'session-gone', 'session-lost'],
    [404, 'not-found', 'no-right'],
    [401, null, 'no-right'],
  ] as const)('ends on a %i (%s) to one of them, and opens no other', async (status, reason, end) => {
    const talk = await talking(talkRig())
    talk.hub.answers.push({ ok: false, status, reason, retryAfterS: null })
    await goes(talk, 30_000)
    expect(talk.last()).toMatchObject({ state: 'ended', reason: end })
    expect(talk.microphone.isOpen).toBe(false)
    expect(talk.hub.requests).toEqual([null, 'sid-1'])
  })

  it.each([
    ['silence', 'silence'],
    ['time-limit', 'time-limit'],
    ['session-gone', 'session-lost'],
    ['access-changed', 'no-right'],
    ['failed', 'failed'],
    ['stopped', 'failed'],
  ] as const)('the hub ends it with %s: %s', async (word, reason: TalkEnd) => {
    const talk = await talking(talkRig())
    talk.hub.ends(word)
    expect(talk.last()).toMatchObject({ state: 'ended', reason, report: { detail: word } })
    expect(talk.microphone.isOpen).toBe(false)
    expect(talk.view.hub.last().said('talk.stop')).toEqual([])
    await goes(talk, 10_000)
    expect(states(talk).filter((state) => state === 'starting')).toHaveLength(1)
  })

  it('ends when the microphone is taken away', async () => {
    const talk = await talking(talkRig())
    talk.microphone.breaks()
    expect(talk.last()).toMatchObject({ state: 'ended', reason: 'microphone-lost' })
    await goes(talk, 1_000)
    expect(talk.hub.session).toBeNull()
  })
})

describe('no talk', () => {
  const answer = (status: number | null, reason: string | null): TalkSessionAnswer => ({
    ok: false,
    status,
    reason,
    retryAfterS: 7,
  })
  it.each([
    [answer(409, 'busy'), 'busy'],
    [answer(404, 'not-found'), 'no-right'],
    [answer(403, null), 'no-right'],
    [answer(404, 'talk-unsupported'), 'camera'],
    [answer(503, 'battery-asleep'), 'camera-asleep'],
    [answer(503, 'source-unavailable'), 'failed'],
    [answer(null, null), 'no-answer'],
  ] as const)('the request is answered with %o: %s', async (said, reason: TalkRefusal) => {
    const talk = await shown(talkRig())
    talk.hub.answers.push(said)
    talk.view.session.talk.start()
    await goes(talk, 1_000)
    expect(talk.last()).toMatchObject({ state: 'refused', reason, retryAfterS: 7 })
    expect(talk.microphone.isOpen).toBe(false)
    expect(talk.view.hub.last().said('talk.start')).toEqual([])
  })

  it.each([
    ['busy', 'busy'],
    ['session-gone', 'failed'],
    ['not-found', 'no-right'],
    ['talk-unsupported', 'camera'],
    ['command-unsupported', 'failed'],
  ] as const)('talk.start is refused with %s: %s', async (word: MediaRefusalWord, reason: TalkRefusal) => {
    const talk = await shown(talkRig())
    talk.hub.refuses = word
    talk.view.session.talk.start()
    await goes(talk, 1_000)
    expect(talk.last()).toMatchObject({ state: 'refused', reason, report: { detail: word } })
    expect(talk.microphone.isOpen).toBe(false)
    expect(talk.view.hub.last().said('talk.stop')).toEqual([])
  })

  it('the person says no to the microphone: the camera is left alone', async () => {
    const talk = await shown(talkRig())
    talk.microphone.trouble = 'microphone-denied'
    talk.view.session.talk.start()
    await goes(talk, 1_000)
    expect(talk.last()).toMatchObject({ state: 'refused', reason: 'microphone-denied' })
    expect(talk.hub.requests).toEqual([])
  })

  it('a hub that never answers the request, or talk.start', async () => {
    const talk = await shown(talkRig())
    talk.hub.answers.push('lost')
    talk.view.session.talk.start()
    await goes(talk, 20_100)
    expect(talk.last()).toMatchObject({ state: 'refused', reason: 'no-answer' })
    talk.hub.isSilent = true
    talk.view.session.talk.start()
    await goes(talk, 6_000)
    expect(talk.last()).toMatchObject({ state: 'refused', reason: 'no-answer' })
    expect(talk.microphone.isOpen).toBe(false)
  })
})

describe('one press after another', () => {
  it('a press while it talks changes nothing', async () => {
    const talk = await talking(talkRig())
    talk.view.session.talk.start()
    expect(talk.microphone.opened).toBe(1)
    expect(talk.last()?.state).toBe('talking')
  })

  it('a press right after the release waits for the end, and is a session of its own', async () => {
    const talk = await talking(talkRig())
    Object.assign(talk.times, { startMs: 300, microphoneMs: 10, requestMs: 10 })
    talk.view.session.talk.stop()
    talk.view.session.talk.start()
    await goes(talk, 2_000)
    expect(talk.last()?.state).toBe('talking')
    expect(talk.hub.session?.sid).toBe('sid-2')
    // The camera has not let go of its speaker yet when the hub says that the talk is over.
    expect(talk.hub.requests).toEqual([null, null, null])
  })

  it('while the camera lets go of its speaker after the talk before, busy is not the answer', async () => {
    const talk = await talking(talkRig())
    talk.times.letsGoMs = 1_500
    talk.view.session.talk.stop()
    await flush(100)
    talk.view.session.talk.start()
    await goes(talk, 1_000)
    expect(talk.last()?.state).toBe('starting')
    await goes(talk, 1_500)
    expect(talk.last()?.state).toBe('talking')
  })

  it('released while it waits for that: it asks no more', async () => {
    const talk = await talking(talkRig())
    talk.times.letsGoMs = 4_000
    talk.view.session.talk.stop()
    await flush(100)
    talk.view.session.talk.start()
    await goes(talk, 1_000)
    talk.view.session.talk.stop()
    await flush(100)
    const asked = talk.hub.requests.length
    await goes(talk, 10_000)
    expect(talk.hub.requests).toHaveLength(asked)
    expect(talk.last()).toMatchObject({ state: 'ended', reason: 'released' })
  })

  it.each([
    ['another stream', (talk: TalkRig) => talk.view.session.setQuality('high')],
    ['a reconnection', (talk: TalkRig) => talk.view.session.reconnect()],
  ] as const)('%s while the hub opens: busy is our own opening, and not the answer', async (_name, go) => {
    const talk = await shown(talkRig())
    talk.times.requestMs = 6_000
    talk.view.session.talk.start()
    await goes(talk, 1_000)
    go(talk)
    await talk.view.drawn()
    expect(talk.news()).toContainEqual(
      expect.objectContaining({ state: 'ended', reason: 'stream-changed' }),
    )
    talk.times.requestMs = 50
    talk.view.session.talk.start()
    await goes(talk, 4_000)
    expect(talk.last()?.state).toBe('starting')
    await goes(talk, 2_000)
    expect(talk.last()?.state).toBe('talking')
    // The one that was opened for the press before.
    expect(talk.hub.session?.sid).toBe('sid-1')
  })

  it('... but no longer than the hub can take to open', async () => {
    const talk = await shown(talkRig())
    talk.times.requestMs = 60_000
    talk.view.session.talk.start()
    await goes(talk, 1_000)
    talk.view.session.setQuality('high')
    await talk.view.drawn()
    talk.times.requestMs = 50
    talk.view.session.talk.start()
    await goes(talk, 13_000)
    expect(talk.last()?.state).toBe('starting')
    await goes(talk, 2_000)
    expect(talk.last()).toMatchObject({ state: 'refused', reason: 'busy' })
  })

  it('somebody else who talks is told at once', async () => {
    const talk = await shown(talkRig())
    talk.hub.isTakenByOther = true
    talk.view.session.talk.start()
    await flush(200)
    expect(talk.last()).toMatchObject({ state: 'refused', reason: 'busy', retryAfterS: 600 })
    talk.view.session.talk.start()
    await flush(200)
    expect(talk.last()).toMatchObject({ state: 'refused', reason: 'busy' })
  })

  it('five quick presses leave one microphone and one talk', async () => {
    const talk = await shown(talkRig())
    for (let press = 0; press < 5; press += 1) {
      talk.view.session.talk.start()
      await flush(130)
      if (press < 4) talk.view.session.talk.stop()
    }
    await goes(talk, 2_000)
    expect(talk.last()?.state).toBe('talking')
    expect(talk.microphone.opened - talk.microphone.closed).toBe(1)
  })
})

describe('the page answers the end of a talk that another stream ended', () => {
  const ends = async (go: (talk: TalkRig) => void): Promise<TalkRig> => {
    const talk = await talking(talkRig())
    talk.view.events.talk.mockImplementation(({ state }) => {
      if (state === 'ended') go(talk)
    })
    talk.view.session.setQuality('high')
    await talk.view.drawn()
    await talk.view.drawn()
    expect(talk.view.opens().length).toBeGreaterThan(1)
    return talk
  }

  it('it closes the view: no stream stays open', async () => {
    const talk = await ends(({ view }) => view.session.close())
    expect(talk.view.openStreams()).toEqual([])
  })

  it('it asks for the picture again: one stream stays open', async () => {
    const talk = await ends(({ view }) => view.session.reconnect())
    expect(talk.view.openStreams()).toHaveLength(1)
  })
})
