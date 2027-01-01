/**
 * The hub's own test of the live protocol and the book of its connections (planning#1792): the real
 * connections, the real session, a synthetic camera and a clock that a spec moves.
 *
 * Disarm (each was run): no look at a running test in `testTicket` -> "one at a time"; the ticket not
 * spent in `startTest` -> "is spent once"; the test's gate replaced by the plane's places -> "takes no
 * place"; `asGlance` left out -> "as a look"; no second question after `codec-unasked` -> "as a look";
 * `test` not cleared at the end -> "one at a time"; the book not told of an end -> "the last that
 * ended"; `endAll` without the test -> "a hub that stops".
 * The test's connection for sound alone: no look at the one it has -> "one beside it"; not closed with
 * the test -> "ends with the test"; `endAll` without it -> "ends with the test"; `soundAlone` not set on
 * its session -> "the sound and nothing else"; no second line dialled by the test -> "moves its sound".
 */
import {
  decodeHubMessage,
  encodeMediaText,
  type HubMessage,
  type LiveSessionsAnswer,
  LiveSessionsAnswerSchema,
  type LiveTestResult,
  LiveTestResultSchema,
  type MediaReach,
  type PageMessage,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { OPENED, openLive, SessionRig } from '../../media-session/__tests__/fixtures/session-rig.js'
import { LOW, SyntheticCamera } from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import { SyntheticSound } from '../../media-session/__tests__/fixtures/synthetic-sound.js'
import type { LiveOpener, LiveOpenRequest } from '../../media-session/index.js'
import { MEDIA_SOCKET_DEFAULTS } from '../../media-socket/limits.js'
import {
  type MediaConnectionCaller,
  MediaConnections,
  TEST_TICKET_TTL_MS,
  type TestStarted,
} from '../../media-socket/media-connections.js'
import { runHubTest } from '../hub-test.js'
import { LoopCarrier } from '../loop-carrier.js'

const CAMERA = 101
const OTHER_CAMERA = 102
const FAST = { bitsPerSecond: 1_000_000_000, roundTripMs: 0 }
const CREDENTIAL_KEY = 'credential-key-of-ann'
const H264 = openLive(1, CAMERA).accept.yes[0] ?? ''

const reachOf = (cameras: readonly number[]): MediaReach => ({
  live: new Set(cameras),
  recordings: new Set(),
  clips: new Set(),
  talk: new Set(cameras),
})

interface HubOptions {
  /** The opener asks about this codec before it opens anything. */
  readonly asksCodec?: boolean
  /** The cameras hand their sound over so long after it was heard. */
  readonly soundDelayMs?: number
}

/** A hub with two cameras, one stream of each camera at most, and room for one connection. */
function hub(options: HubOptions = {}) {
  const rig = new SessionRig('web-socket', FAST)
  const { clock } = rig
  for (const camera of [CAMERA, OTHER_CAMERA]) {
    rig.cameras.set(camera, new SyntheticCamera(clock, LOW))
    rig.sounds.set(camera, new SyntheticSound(clock, { delayMs: options.soundDelayMs ?? 0 }))
  }
  const soundAlone: LiveOpenRequest[] = []
  const asked: LiveOpenRequest[] = []
  const opener: LiveOpener = {
    open: (request) => {
      asked.push(request)
      const isUnasked = options.asksCodec === true && !request.accept.yes.includes(H264)
      return Promise.resolve(
        isUnasked
          ? { ok: false, refusal: { reason: 'codec-unasked', fallback: false, codec: H264 } }
          : rig.openingOf(request.camera),
      )
    },
    openSoundOnly: (request) => {
      soundAlone.push(request)
      const sound = rig.sounds.get(request.camera)
      if (sound === undefined) {
        return Promise.resolve({ ok: false, refusal: { reason: 'not-found', fallback: false } })
      }
      const opened = { ...OPENED, audio: true }
      return Promise.resolve({ ok: true, opened, sound, release: () => sound.release() })
    },
  }
  const connections = new MediaConnections({
    settings: () => ({ ...MEDIA_SOCKET_DEFAULTS, connectionsPerHub: 1, streamsPerCamera: 1 }),
    liveProtocolDefault: () => 'hub',
    logger: rig.logger,
    openerFor: () => opener,
    clock,
  })
  const ann: MediaConnectionCaller = {
    connectionId: 'ann-1',
    userId: 'ann',
    username: 'ann',
    credentialKey: CREDENTIAL_KEY,
    reach: reachOf([CAMERA, OTHER_CAMERA]),
    place: 'app',
  }
  /** A person's connection: what the hub says on it, and what the page says. */
  const person = () => {
    const heard: HubMessage[] = []
    expect(connections.reserve(ann)).toBeNull()
    let says: (message: PageMessage) => void = () => {}
    let lost: () => void = () => {}
    const carrier = connections.start(ann, (events) => {
      const loop = new LoopCarrier(clock)
      loop.onConfirmed = (total) => events.confirmed(total)
      loop.onArrived = (message) => {
        const read = typeof message === 'string' ? decodeHubMessage(message) : null
        if (read?.ok === true) heard.push(read.value)
      }
      says = (message) => events.text(encodeMediaText(message))
      lost = () => events.lost('the socket closed')
      return loop
    })
    if (carrier === null) throw new Error('no place')
    says({ t: 'hello', caps: [] })
    return { heard, says: (message: PageMessage) => says(message), lost: () => lost() }
  }
  const test = (more: Partial<Parameters<typeof runHubTest>[1]> = {}): Promise<LiveTestResult> =>
    runHubTest({ connections, clock, random: () => 0.5 }, { deviceId: CAMERA, ...more })
  /** Moves the hub's clock and the timers of the test's page together, under `vi.useFakeTimers`. */
  const runBoth = async (ms: number): Promise<void> => {
    for (let left = ms; left > 0; left -= 5) {
      await rig.run(5, 5)
      vi.advanceTimersByTime(5)
      await Promise.resolve()
      await Promise.resolve()
    }
  }
  const run = (ms: number): Promise<void> => rig.run(ms, 5)
  return { rig, clock, connections, asked, soundAlone, person, test, run, runBoth }
}

const TEN_S = 10_000

describe("the hub's own test of the live protocol", () => {
  it('reports both ends of a real stream of the camera, and ends by itself', async () => {
    const { test, run, connections } = hub()
    const running = test()
    await run(TEN_S / 2)
    const [open] = connections.sessions().open
    expect(open).toMatchObject({ test: true, userId: 'live-test', carrier: 'web-socket' })
    expect(open?.streams[0]).toMatchObject({ deviceId: CAMERA, served: 'low', runs: 1 })
    await run(TEN_S / 2 + 50)
    const result = await running
    expect(LiveTestResultSchema.parse(result)).toEqual(result)
    if (!result.ok) throw new Error(result.reason)
    expect(result.report.receiving.pictures).toBeGreaterThan(240)
    expect(result.report.receiving).toMatchObject({ runs: 1, leftOut: 0, ended: null })
    expect(result.report.hub).toMatchObject({ deviceId: CAMERA, reason: 'closed by the page' })
    const after = connections.sessions()
    expect(after.open).toEqual([])
    expect(after.ended[0]).toMatchObject({ test: true, endReason: 'normal' })
  })

  it('runs one at a time: a second is answered busy, and the next one runs after the end', async () => {
    const { test, run } = hub()
    const first = test({ durationS: 2 })
    await run(500)
    expect(await test()).toEqual({ ok: false, reason: 'busy' })
    await run(1_600)
    expect((await first).ok).toBe(true)
    const next = test({ durationS: 1 })
    await run(1_100)
    expect((await next).ok).toBe(true)
  })

  it('has a ticket that is spent once, and that is void when nobody spent it in time', async () => {
    const { connections, clock, run } = hub()
    const asked = { camera: CAMERA, onStreamEnded: () => {} }
    const ticket = connections.testTicket()
    if (ticket === null) throw new Error('no ticket')
    expect(connections.testTicket()).toBeNull()
    expect(connections.startTest('another', asked, new LoopCarrier(clock))).toBeNull()
    const started = connections.startTest(ticket, asked, new LoopCarrier(clock))
    expect(started).not.toBeNull()
    expect(connections.startTest(ticket, asked, new LoopCarrier(clock))).toBeNull()
    expect(connections.testTicket()).toBeNull()
    started?.end()
    const late = connections.testTicket()
    if (late === null) throw new Error('no ticket after the end')
    await run(TEST_TICKET_TTL_MS + 5)
    expect(connections.startTest(late, asked, new LoopCarrier(clock))).toBeNull()
    expect(connections.testTicket()).not.toBeNull()
  })

  it('takes no place: not of a connection, not of the camera, and it is no watcher', async () => {
    const { test, run, connections, person } = hub()
    const running = test({ durationS: 2 })
    await run(500)
    expect(connections.size).toBe(0)
    expect(connections.watchedCameras()).toEqual([])
    // The one connection this hub has room for, and the one stream this camera has.
    const ann = person()
    ann.says(openLive(1, CAMERA))
    await run(200)
    expect(ann.heard.map(({ t }) => t)).toContain('opened')
    expect(ann.heard.map(({ t }) => t)).not.toContain('refused')
    expect(connections.watchedCameras()).toEqual([CAMERA])
    await run(1_500)
    expect((await running).ok).toBe(true)
  })

  it('opens as a look, whatever its page asks, and takes the codec the camera has', async () => {
    const { test, run, asked } = hub({ asksCodec: true })
    const running = test({ durationS: 1 })
    await run(1_100)
    const result = await running
    expect(asked.map(({ start }) => start.intent)).toEqual(['glance', 'glance'])
    expect(asked[1]?.accept.yes).toEqual([H264])
    expect(result.ok && result.report.receiving.pictures).toBeGreaterThan(10)
  })

  it('serves its one camera live and nothing else: no talk, no other camera', async () => {
    const { connections, clock, run } = hub()
    const ticket = connections.testTicket() ?? ''
    const loop = new LoopCarrier(clock)
    const heard: HubMessage[] = []
    loop.onArrived = (message) => {
      const read = typeof message === 'string' ? decodeHubMessage(message) : null
      if (read?.ok === true) heard.push(read.value)
    }
    const started: TestStarted | null = connections.startTest(
      ticket,
      { camera: CAMERA, onStreamEnded: () => {} },
      loop,
    )
    if (started === null) throw new Error('not started')
    loop.onConfirmed = (total) => started.confirmed(total)
    const says = (message: PageMessage): void => started.text(encodeMediaText(message))
    says({ t: 'hello', caps: [] })
    says({ ...openLive(1, CAMERA), talk: true })
    says(openLive(2, OTHER_CAMERA))
    await run(100)
    const welcome = heard.find((message) => message.t === 'welcome')
    expect(welcome?.t === 'welcome' && welcome.features).not.toContain('talk')
    expect(welcome?.t === 'welcome' && welcome.limits).toEqual({ streams: 1 })
    expect(heard.find((message) => message.t === 'opened')).toMatchObject({
      stream: 1,
      talk: false,
    })
    expect(heard.find((message) => message.t === 'refused')).toMatchObject({ stream: 2 })
    started.end()
  })

  it('is ended by a hub that stops, and none is promised after that', async () => {
    const { test, run, connections } = hub()
    const running = test({ durationS: 2 })
    await run(500)
    connections.stop()
    expect(connections.sessions().ended[0]).toMatchObject({ test: true, endReason: 'hub-stopping' })
    expect(connections.testTicket()).toBeNull()
    await run(1_600)
    const result = await running
    expect(result.ok && result.report.hub?.reason).toBe('hub-stopping')
  })
})

describe("the sound of the hub's own test", () => {
  const asked = { camera: CAMERA, onStreamEnded: () => {} }
  /** A test that runs, and what the hub says on a connection for sound alone beside it. */
  function begun() {
    const made = hub()
    const { connections, clock } = made
    const started = connections.startTest(
      connections.testTicket() ?? '',
      asked,
      new LoopCarrier(clock),
    )
    if (started === null) throw new Error('no test')
    const heard: HubMessage[] = []
    const loop = new LoopCarrier(clock)
    loop.onArrived = (message) => {
      const read = typeof message === 'string' ? decodeHubMessage(message) : null
      if (read?.ok === true) heard.push(read.value)
    }
    return { ...made, started, heard, loop }
  }

  it('has one connection for sound alone beside it, which takes no place and is in the book', async () => {
    const { connections, clock, started, loop, person, run } = begun()
    const sound = started.soundAlone(loop)
    expect(sound).not.toBeNull()
    expect(started.soundAlone(new LoopCarrier(clock))).toBeNull()
    expect(connections.size).toBe(0)
    expect(connections.watchedCameras()).toEqual([])
    const booked = connections.sessions().open.map((one) => [one.test, one.soundAlone])
    expect(booked.toSorted()).toEqual([
      [true, false],
      [true, true],
    ])
    // The one connection this hub has room for is still free.
    person().says(openLive(1, CAMERA))
    await run(200)
    expect(connections.watchedCameras()).toEqual([CAMERA])
    // It ended by itself: the test may have another one.
    sound?.end()
    expect(started.soundAlone(new LoopCarrier(clock))).not.toBeNull()
    started.end()
  })

  it('serves the sound of its camera there and nothing else', async () => {
    const { started, loop, heard, run, soundAlone } = begun()
    const sound = started.soundAlone(loop)
    sound?.text(encodeMediaText({ t: 'hello', caps: [] }))
    sound?.text(encodeMediaText(openLive(1, CAMERA)))
    sound?.text(encodeMediaText({ ...openLive(2, OTHER_CAMERA), pictures: false }))
    sound?.text(encodeMediaText({ ...openLive(3, CAMERA), audio: true, pictures: false }))
    await run(300)
    const refused = heard.flatMap((message) => (message.t === 'refused' ? [message] : []))
    expect(refused.map(({ stream, reason }) => [stream, reason])).toEqual([
      [1, 'command-unsupported'],
      [2, 'not-found'],
    ])
    expect(heard.find((message) => message.t === 'opened')).toMatchObject({ stream: 3 })
    // As a look: a camera that sleeps is not woken for the sound of a test.
    expect(soundAlone.map(({ camera, start }) => [camera, start.intent])).toEqual([
      [CAMERA, 'glance'],
    ])
    started.end()
  })

  it('ends with the test, and with a hub that stops', async () => {
    const one = begun()
    one.started.soundAlone(one.loop)
    one.started.end()
    expect(one.connections.sessions().open).toEqual([])
    expect(
      one.connections
        .sessions()
        .ended.map(({ soundAlone }) => soundAlone)
        .toSorted(),
    ).toEqual([false, true])
    expect(one.started.soundAlone(new LoopCarrier(one.clock))).toBeNull()
    const other = begun()
    other.started.soundAlone(other.loop)
    other.connections.stop()
    expect(other.connections.sessions().open).toEqual([])
    const reasons = other.connections.sessions().ended.map(({ endReason }) => endReason)
    expect(reasons).toEqual(['hub-stopping', 'hub-stopping'])
  })

  it('moves its sound to that connection where it arrives late for its pictures, and says so', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    try {
      const { test, runBoth, connections, soundAlone } = hub({ soundDelayMs: 400 })
      const running = test({ audio: true, durationS: 8 })
      await runBoth(4_000)
      const open = connections.sessions().open.map((one) => [one.test, one.soundAlone])
      expect(open.toSorted()).toEqual([
        [true, false],
        [true, true],
      ])
      await runBoth(4_100)
      const result = await running
      if (!result.ok) throw new Error(result.reason)
      const { sound } = result.report
      expect(sound).toMatchObject({ place: 'own-connection', connection: 'made' })
      expect(sound?.moves.map(({ to }) => to)).toEqual(['own-connection'])
      expect(sound?.apart?.frames).toBeGreaterThan(50)
      expect(soundAlone.map(({ camera }) => camera)).toEqual([CAMERA])
      // The hub's last word is of the stream with the pictures, not of the one for sound.
      expect(result.report.hub).toMatchObject({ stream: 1, reason: 'closed by the page' })
      // Both connections of the test are over with it.
      expect(connections.sessions().open).toEqual([])
      expect(connections.testTicket()).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the book of the connections', () => {
  const streamOf = (answer: LiveSessionsAnswer) => answer.open[0]?.streams[0]

  it('shows an open connection as it is now, and keeps the last that ended', async () => {
    const { connections, person, run } = hub()
    const ann = person()
    ann.says(openLive(1, CAMERA))
    await run(2_000)
    const now = connections.sessions()
    expect(LiveSessionsAnswerSchema.parse(now)).toEqual(now)
    expect(now.open[0]).toMatchObject({
      connectionId: 'ann-1',
      carrier: 'web-socket',
      place: 'app',
      soundAlone: false,
      test: false,
      userId: 'ann',
      username: 'ann',
      endReason: null,
    })
    expect(streamOf(now)).toMatchObject({
      stream: 1,
      deviceId: CAMERA,
      shows: 'live',
      served: OPENED.served,
      codecPath: 'as-is',
      codec: H264,
      runs: 1,
      ended: null,
    })
    expect(streamOf(now)?.pictures).toBeGreaterThan(0)
    expect(streamOf(now)?.width).toBeGreaterThan(0)
    ann.says({ t: 'close', stream: 1 })
    ann.says(openLive(2, OTHER_CAMERA))
    await run(500)
    const later = connections.sessions().open[0]?.streams ?? []
    expect(later.map(({ stream, ended }) => [stream, ended?.reason ?? null])).toEqual([
      [2, null],
      [1, 'closed by the page'],
    ])
    ann.lost()
    const after = connections.sessions()
    expect(after.open).toEqual([])
    expect(after.ended[0]).toMatchObject({ connectionId: 'ann-1', endReason: 'carrier-lost' })
    expect(after.ended[0]?.streams.map(({ ended }) => ended?.reason)).toEqual([
      'carrier-lost',
      'closed by the page',
    ])
    expect(after.ended[0]?.roundTripMs).toBeNull()
  })

  it('holds no credential key of who is connected', async () => {
    const { connections, person, run } = hub()
    person().says(openLive(1, CAMERA))
    await run(200)
    expect(JSON.stringify(connections.sessions())).not.toContain(CREDENTIAL_KEY)
  })
})
