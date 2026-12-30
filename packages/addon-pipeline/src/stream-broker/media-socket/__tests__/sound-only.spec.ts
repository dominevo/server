/**
 * A stream without pictures (`open` with `pictures: false`, planning#1756, D1335): sound from now, no
 * picture, no quality steps, talk on it, and paced by what the carrier confirmed, never by the page.
 *
 * Disarm (each was run): `pictures: false` sent down the path of a view -> 11 rows; the waiting sound
 * not trimmed -> "a slow reader"; no floor on `heardAtMs` -> "no backlog"; `release` not called ->
 * "the last stream closes".
 */
import { decodeAudioConfig, type PageMessage } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { FakeSounds } from '../../camera-sound/__tests__/fixtures/fake-sounds.js'
import type { SoundFrame, SoundListener } from '../../camera-sound/sound-frame.js'
import { openLive, SessionRig } from '../../media-session/__tests__/fixtures/session-rig.js'
import { LOW, SyntheticCamera } from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import { configOf, SOUND_FRAME_MS } from '../../media-session/__tests__/fixtures/synthetic-sound.js'
import { fakeIntercom, quietLogger } from '../../talk/__tests__/talk-fixtures.js'
import { TalkLeases } from '../../talk/talk-lease.js'
import { createTalkSessions, type TalkSessions } from '../../talk/talk-sessions.js'
import { WEBRTC_FALLBACK_PROFILE } from '../../webrtc/webrtc-fallback-profile.js'
import { UNUSED_SOURCE_RELEASE_MS } from '../limits.js'
import { createLiveOpener } from '../live-opener.js'
import type { MediaLiveSources } from '../live-sources.js'
import { FakeConversions } from './fixtures/fake-sources.js'
import {
  type DialOptions,
  fakeTime,
  type MediaClient,
  pass,
  reachOf,
  SocketRig,
} from './fixtures/socket-rig.js'

const CAMERA = 101

type Open = Extract<PageMessage, { t: 'open' }>
const soundOnly = (stream = 1, over: Partial<Open> = {}): Open => ({
  ...openLive(stream, CAMERA),
  audio: true,
  talk: true,
  pictures: false,
  ...over,
})

const frame = (heardAtMs: number, number = 0, config = configOf(16_000)): SoundFrame => ({
  data: new Uint8Array(250).fill(number & 0xff),
  config,
  heardAtMs,
  durationMs: SOUND_FRAME_MS,
})

const framesOf = (client: MediaClient) =>
  client.page.sound(1).filter(({ header }) => header.kind === 'audio-frame')

const kinds = (client: MediaClient): readonly string[] =>
  client.page.media.map(({ header }) => header.kind)

describe.each([
  'web-socket',
  'data-channel',
] as const)('sound without pictures on a %s', (carrier) => {
  let rig: SocketRig
  let sessions: TalkSessions
  /** When the newest frame of the camera was heard: the clock of a camera does not step back. */
  let heardAt = 0

  beforeEach(async () => {
    heardAt = 0
    const intercom = fakeIntercom()
    sessions = createTalkSessions({ logger: quietLogger(), intercom, leases: new TalkLeases() })
    const talk = { sessions: () => sessions, hasIntercom: (id: number) => intercom.hasIntercom(id) }
    rig = await new SocketRig(carrier, undefined, talk).start()
    rig.sounds.available.add('low')
  })
  afterEach(async () => {
    await rig.stop()
    await sessions.dispose()
    vi.useRealTimers()
  })

  async function listening(open = soundOnly(), options: DialOptions = {}): Promise<MediaClient> {
    const client = await rig.dial(options)
    client.page.say(open)
    await vi.waitFor(() => expect(client.page.said('opened')).toHaveLength(1))
    await vi.waitFor(() => expect(rig.sounds.listeners.size).toBe(open.audio ? 1 : 0))
    return client
  }

  /** The camera is heard now. */
  const hears = async (client: MediaClient, count: number): Promise<void> => {
    const before = framesOf(client).length
    for (let n = 0; n < count; n += 1) {
      heardAt = Math.max(heardAt + SOUND_FRAME_MS, performance.now())
      rig.sounds.gives(frame(heardAt, n))
    }
    await vi.waitFor(() => expect(framesOf(client).length).toBeGreaterThanOrEqual(before + count))
  }

  const talkSid = async (): Promise<string> =>
    (await sessions.open({ deviceId: CAMERA, owner: 'login-of-ann', sid: null })).sid

  const refusals = async (client: MediaClient, count: number) => {
    await vi.waitFor(() => expect(client.page.said('refused')).toHaveLength(count))
    return [...client.page.said('refused')].sort((a, b) => a.stream - b.stream)
  }

  it('sends sound and no picture, and asks no picture of the camera', async () => {
    const client = await listening()
    expect(client.page.said('welcome')[0]?.features).toContain('sound-only')
    expect(client.page.said('opened')[0]).toMatchObject({
      served: null,
      audio: true,
      talk: true,
      recorded: false,
    })
    await hears(client, 3)
    expect(kinds(client)).toEqual(['audio-config', 'audio-frame', 'audio-frame', 'audio-frame'])
    expect(client.page.said('run')).toMatchObject([{ source: 'live', run: 1, rate: 1 }])
    expect(client.page.said('audio')).toEqual([{ t: 'audio', stream: 1, on: true, reason: null }])
    expect(rig.cameras).toEqual([])
    expect(rig.watching(CAMERA)).toBe(1)
  })

  it('asks for plain AAC, which a view does not', async () => {
    const asked: SoundListener[] = []
    const listen = rig.sounds.listen
    rig.sounds.listen = (deviceId, camStreamId, listener) => {
      asked.push(listener)
      return listen(deviceId, camStreamId, listener)
    }
    const client = await listening()
    // Who asks whether there is sound, and the stream itself.
    expect(asked.map(({ plainAac }) => plainAac)).toEqual([true, true])
    client.page.say({ t: 'close', stream: 1 })
    await vi.waitFor(() => expect(rig.sounds.listeners.size).toBe(0))
    asked.length = 0
    client.page.say({ ...openLive(2, CAMERA), audio: true })
    await vi.waitFor(() => expect(asked.length).toBeGreaterThan(0))
    expect(asked.map(({ plainAac }) => plainAac)).not.toContain(true)
  })

  it('ends as a view does when its source is gone', async () => {
    const client = await listening()
    await hears(client, 1)
    for (const listener of [...rig.sounds.listeners.keys()]) listener.onLost?.('the source ended')
    await vi.waitFor(() =>
      expect(client.page.said('ended')).toMatchObject([
        { stream: 1, reason: 'source-lost', fallback: false },
      ]),
    )
    expect(rig.sounds.listeners.size).toBe(0)
  })

  it('takes no steps of quality when the quality is left to the hub', async () => {
    const client = await listening(soundOnly(1, { profile: 'auto' }))
    expect(client.page.said('opened')[0]?.auto).toBeUndefined()
    await hears(client, 1)
    expect(client.page.said('profile')).toEqual([])
  })

  it('has no backlog: what was heard before the stream opened is not sent', async () => {
    rig.sounds.held.push(frame(performance.now() - 2_000, 77))
    const client = await listening()
    // A source hands over what it held when it is first listened to: heard before, it is not sent.
    rig.sounds.gives(frame(performance.now() - 2_000, 88))
    await hears(client, 1)
    expect(framesOf(client).map(({ payload }) => payload[0])).toEqual([0])
  })

  it('goes on for a page that never confirms, and takes a confirmation without a word', async () => {
    const client = await listening()
    for (let turn = 0; turn < 4; turn += 1) await hears(client, 10)
    client.page.say({ t: 'ack', stream: 1, seq: 3, bufferMs: 0 })
    await hears(client, 2)
    expect(client.page.said('refused')).toEqual([])
    expect(client.page.said('ended')).toEqual([])
  })

  it('says a new config before the first frame of a source that came back another', async () => {
    const client = await listening()
    await hears(client, 1)
    rig.sounds.gives(frame(heardAt + 500, 1, configOf(48_000)))
    await vi.waitFor(() => expect(kinds(client)).toHaveLength(4))
    expect(kinds(client)).toEqual(['audio-config', 'audio-frame', 'audio-config', 'audio-frame'])
    const [first, second] = client.page
      .sound(1)
      .filter(({ header }) => header.kind === 'audio-config')
      .map(({ payload }) => decodeAudioConfig(payload))
    expect(first).toMatchObject({ ok: true, value: { sampleRate: 16_000 } })
    expect(second).toMatchObject({ ok: true, value: { sampleRate: 48_000 } })
  })

  it('accepts a camera without sound, says so, and can talk to it', async () => {
    rig.sounds.available.clear()
    const listen = rig.sounds.listen
    rig.sounds.listen = (deviceId, camStreamId, listener: SoundListener) => {
      const held = listen(deviceId, camStreamId, listener)
      listener.onSilence('no-track')
      return held
    }
    const client = await listening()
    expect(client.page.said('opened')[0]).toMatchObject({ audio: false, talk: true })
    await vi.waitFor(() =>
      expect(client.page.said('audio')).toEqual([
        { t: 'audio', stream: 1, on: false, reason: 'no-track' },
      ]),
    )
    client.page.say({ t: 'talk.start', stream: 1, talkSid: await talkSid() })
    await vi.waitFor(() => expect(client.page.said('talk.started')).toHaveLength(1))
  })

  it('talks before the first sound frame, and a muted stream may be turned on', async () => {
    const client = await listening(soundOnly(1, { audio: false }))
    client.page.say({ t: 'talk.start', stream: 1, talkSid: await talkSid() })
    await vi.waitFor(() => expect(client.page.said('talk.started')).toHaveLength(1))
    expect(kinds(client)).toEqual([])
    client.page.say({ t: 'setAudio', stream: 1, on: true })
    await vi.waitFor(() => expect(rig.sounds.listeners.size).toBe(1))
    await hears(client, 1)
  })

  it('gives the sound and refuses the talk to a login that may not talk', async () => {
    const reach = { ...reachOf(CAMERA), talk: new Set<number>() }
    const client = await listening(soundOnly(), { reach })
    expect(client.page.said('opened')[0]?.talk).toBe(false)
    await hears(client, 1)
    client.page.say({ t: 'talk.start', stream: 1, talkSid: 'any' })
    await vi.waitFor(() =>
      expect(client.page.said('talk.refused')).toMatchObject([{ reason: 'not-found' }]),
    )
  })

  it('answers a camera outside the live reach as a view does, and listens to nothing', async () => {
    const reach = { ...reachOf(CAMERA), live: new Set<number>() }
    const client = await rig.dial({ reach })
    client.page.say(openLive(1, CAMERA))
    client.page.say(soundOnly(2))
    const [view, sound] = await refusals(client, 2)
    expect({ ...sound, stream: 1 }).toEqual(view)
    expect(rig.sounds.asked).toBe(0)
  })

  it('refuses a start in a recording or a clip by name', async () => {
    const client = await rig.dial()
    client.page.say(soundOnly(1, { start: { kind: 'recorded', atMs: 1_000 } }))
    client.page.say(
      soundOnly(2, { start: { kind: 'clip', clipId: 'a', provider: 'b', offsetMs: 0 } }),
    )
    expect(await refusals(client, 2)).toMatchObject([
      { stream: 1, reason: 'command-unsupported', fallback: false },
      { stream: 2, reason: 'command-unsupported', fallback: false },
    ])
    expect(rig.sounds.asked).toBe(0)
  })

  it('refuses the commands of pictures on such a stream', async () => {
    const client = await listening()
    client.page.say({ t: 'setProfile', stream: 1, profile: 'low' })
    client.page.say({ t: 'keyframe', stream: 1 })
    expect((await refusals(client, 2)).map(({ reason }) => reason)).toEqual([
      'command-unsupported',
      'command-unsupported',
    ])
  })

  it('follows the rules of a view for a camera on battery', async () => {
    vi.mocked(rig.sources.admit).mockImplementation(async ({ liveIntent }) =>
      liveIntent ? { admit: true } : { admit: false, reason: 'battery-asleep', detail: 'asleep' },
    )
    const client = await rig.dial()
    const glance = { kind: 'live', intent: 'glance' } as const
    client.page.say({ ...openLive(1, CAMERA), start: glance })
    client.page.say(soundOnly(2, { start: glance }))
    const [view, sound] = await refusals(client, 2)
    expect({ ...sound, stream: 1 }).toEqual(view)
    expect(rig.sounds.asked).toBe(0)
  })

  it('ends with the reason of the hub when the right is withdrawn, and stops listening', async () => {
    const client = await listening()
    rig.plane?.mediaReach?.end(client.connectionId, 'access-changed')
    await vi.waitFor(() =>
      expect(client.page.said('bye')).toMatchObject([{ reason: 'access-changed' }]),
    )
    expect(rig.sounds.listeners.size).toBe(0)
  })

  it('lets the source go when the last stream closes', async () => {
    fakeTime()
    const client = await rig.dial()
    client.page.say(soundOnly())
    await pass(2_000)
    expect(rig.sounds.listeners.size).toBe(1)
    client.page.say({ t: 'close', stream: 1 })
    await pass(1_000)
    expect(rig.sounds.listeners.size).toBe(0)
    await pass(UNUSED_SOURCE_RELEASE_MS)
    expect(rig.sources.releaseUnused).toHaveBeenCalledWith(CAMERA, 'low')
  })
})

/** The real opener behind a modelled carrier: one clock, so the same run gives the same bytes. */
function modelled(leavesAt?: (from: number, bits: number) => number) {
  const sounds = new FakeSounds(new Set(['low']))
  let clock: SessionRig['clock'] | null = null
  const sources: MediaLiveSources = {
    slots: async (deviceId) => [
      {
        deviceId,
        profile: 'low',
        sourceCamStreamId: 'low',
        brokerId: `${deviceId}/low`,
        status: 'streaming',
      },
    ],
    admit: async () => ({ admit: true }),
    broker: async () => ({
      getStats: () => ({ codec: 'h264' }),
      onSdpParameterSets: () => () => {},
      // A camera of its own for each who attaches: the first one only reads its codec.
      attachFromCurrentGop: (handlers) => new SyntheticCamera(clock!, LOW, 5).attach(handlers),
    }),
    releaseUnused: async () => {},
    viewProfile: () => WEBRTC_FALLBACK_PROFILE,
    rungKbps: () => null,
    conversions: new FakeConversions(),
    sounds,
  }
  const rig = new SessionRig(
    'web-socket',
    { bitsPerSecond: 1_000_000, roundTripMs: 20, ...(leavesAt ? { leavesAt } : {}) },
    {
      opener: createLiveOpener({
        sources,
        logger: specLogger(),
        attribution: { kind: 'ws-live', sessionId: 'connection' },
      }),
    },
  )
  clock = rig.clock
  return { rig, sounds }
}

describe('a stream with pictures, as before', () => {
  const run = async (open: Open) => {
    const { rig, sounds } = modelled()
    sounds.held.push(frame(0, 9))
    rig.page.say(open)
    await rig.run(3_000)
    return {
      texts: rig.page.texts,
      media: rig.page.media.map(({ header, payload, at }) => ({
        header,
        at,
        payload: Buffer.from(payload).toString('base64'),
      })),
    }
  }

  it('is byte for byte the same with `pictures` absent and `true`', async () => {
    const absent = await run({ ...openLive(1, CAMERA), audio: true })
    const asked = await run({ ...openLive(1, CAMERA), audio: true, pictures: true })
    expect(absent.media.some(({ header }) => header.kind === 'video-unit')).toBe(true)
    expect(absent.media.some(({ header }) => header.kind === 'audio-frame')).toBe(true)
    expect(asked).toEqual(absent)
  })
})

describe('a slow reader of sound', () => {
  it('loses the old sound, holds little, and goes on when it reads again', async () => {
    const STALL = { from: 2_000, to: 8_000 }
    const { rig, sounds } = modelled((from, bits) =>
      from >= STALL.from && from < STALL.to ? STALL.to : from + bits / 1_000,
    )
    rig.page.say(soundOnly())
    await rig.run(100)
    let number = 0
    const tick = (): void => {
      sounds.gives(frame(rig.clock.now(), number++))
      sounds.held.length = 0
      rig.clock.after(SOUND_FRAME_MS, tick)
    }
    tick()
    await rig.run(12_000)
    const frames = rig.page.sound(1).filter(({ header }) => header.kind === 'audio-frame')
    const times = frames.map(({ header }) => header.timeMs)
    // Six seconds stalled: what the carrier had taken already, and about a second that waited.
    expect(number - frames.length).toBeGreaterThan(Math.floor(3_000 / SOUND_FRAME_MS))
    const gaps = times.slice(1).map((time, at) => time - times[at]!)
    expect(Math.max(...gaps)).toBeGreaterThan(3_000)
    // What comes after the hole is the newest: at most a second older than the reading.
    const afterTheHole = times[gaps.indexOf(Math.max(...gaps)) + 1]!
    expect(afterTheHole).toBeGreaterThan(STALL.to - 1_500 - 100)
    expect(times.at(-1)).toBeGreaterThan(11_500)
    rig.page.say({ t: 'close', stream: 1 })
    await rig.run(100)
    const [ended] = rig.lines('media stream ended')
    expect(ended?.meta).toMatchObject({ pictures: false, sound: { shed: expect.any(Number) } })
    expect(ended?.meta).not.toMatchObject({ sound: { shed: 0 } })
  })
})
