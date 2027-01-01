/**
 * A test of the live protocol on a real session: the report of both ends, a line that is bad for
 * that session alone, and the sound that moves to a connection of its own as on a page
 * (planning#1792).
 *
 * Disarm (each was run): the session not told to tell -> "the hub's side"; the carrier not shaped ->
 * "a slow line", "a hole"; confirmations not delayed -> "as late as the way back"; the hole not held ->
 * "nothing passes"; `pictures: false` left out -> "sound alone".
 * The page's `ack` handed over at once -> "the way back of the line" (run).
 * The sound (each was run): `lateSeen` not told to the page's own part -> "moves the sound", "what
 * each place brought", "no connection for it can be made", "gives the sound back"; the screen's wish
 * for a longer hold never told -> "gives the sound back"; `fitsSound` left out of `changed` -> "what
 * each place brought", "gives the sound back"; the tap left off the second connection, or the second
 * dial not offered to the link -> "moves the sound", "what each place brought", "gives the sound back".
 * The page's part not told of a `profile` -> "opens its sound anew"; the beside meter not told of what
 * came by the other connection -> "gives the sound back", "opens its sound anew"; a dial that did not
 * answer read as none -> "still being made".
 */
import {
  HUB_TO_PAGE_KINDS,
  type LiveHubSide,
  type LiveTestLine,
  type LiveTestReport,
  LiveTestReportSchema,
  type LiveTestScenario,
  MediaReassembler,
} from '@dominevo/types'
import type {
  ConnectionPurpose,
  DialCarrier,
} from '@dominevo/ui-library/media-player/without-screen'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocketModel } from '../../media-session/__tests__/fixtures/carrier-models.js'
import { FakeClock } from '../../media-session/__tests__/fixtures/fake-clock.js'
import {
  OPEN_GATE,
  OPENED,
  SessionRig,
} from '../../media-session/__tests__/fixtures/session-rig.js'
import {
  type CameraShape,
  LOW,
  SyntheticCamera,
} from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import { SyntheticSound } from '../../media-session/__tests__/fixtures/synthetic-sound.js'
import type { LiveOpener, LiveOpenRequest } from '../../media-session/index.js'
import { MediaSession } from '../../media-session/media-session.js'
import { NotRewrittenLog } from '../../media-session/not-rewritten-log.js'
import { dialOver, openOf, runLiveTest } from '../live-test.js'
import { ShapedLine, shapeCarrier } from '../shaped-line.js'

const CAMERA = 101
const OTHER_CAMERA = 102
const ACCEPT = { yes: ['avc1.640028'], no: [] }
const FAST = { bitsPerSecond: 1_000_000_000, roundTripMs: 0 }
const AS_IS: LiveTestLine = { kind: 'as-is' }
const STEP_MS = 5
/** From the dial to the `welcome`, on the slowest line of these specs. */
const CONNECTS_WITHIN_MS = 1_000

type Heard = (message: string | Uint8Array) => void

interface Tested {
  readonly report: LiveTestReport
  readonly ended: readonly LiveHubSide[]
}

/** The same numbers every run, and other ones for each line. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296
    return state / 4_294_967_296
  }
}

interface Begun {
  /** @param tells `false`: the session is given nobody to tell of its streams. */
  readonly tells?: boolean
  readonly camera?: number
  /** `false`: no connection for sound alone can be made. `silent`: one is dialled and never answers. */
  readonly soundDial?: boolean | 'silent'
  /** So long after the test began the hub serves the pictures as `high`, and says so. */
  readonly servesHighAfterMs?: number
  /** On the connection with the pictures every frame of sound waits, between 300 and 500 ms. */
  readonly soundWaits?: boolean
}

/**
 * A line on which the sound waits behind the pictures: each frame of it is handed on 300 to 500 ms
 * after it arrived, a little more or less than the one before, so none overtakes another.
 */
function holdsSoundBack(clock: FakeClock, heard: Heard): Heard {
  const reader = new MediaReassembler({ accept: HUB_TO_PAGE_KINDS })
  let frames = 0
  return (message) => {
    const taken = typeof message === 'string' ? null : reader.take(message)
    if (taken?.status !== 'complete' || taken.message.header.kind !== 'audio-frame') {
      return heard(message)
    }
    const waitMs = 300 + 40 * Math.abs((frames % 10) - 5)
    frames += 1
    clock.after(waitMs, () => heard(message))
  }
}

/** A hub with two cameras that have sound, and a test on connections of its own. */
class TestHub {
  /** Lends its clock, its logger and its camera's opening; its own session is not used. */
  readonly rig = new SessionRig('web-socket', FAST)
  readonly clock: FakeClock = this.rig.clock
  /** Every `open` without pictures, on a connection for sound alone. */
  readonly soundAlone: LiveOpenRequest[] = []
  /** Every `setAudio` a page said on its connection with the pictures. */
  readonly setAudio: boolean[] = []

  /** @param soundDelayMs the camera hands its sound over so long after it was heard. */
  constructor(shape: CameraShape = LOW, soundDelayMs = 0) {
    for (const camera of [CAMERA, OTHER_CAMERA]) {
      this.rig.cameras.set(camera, new SyntheticCamera(this.clock, shape))
      this.rig.sounds.set(camera, new SyntheticSound(this.clock, { delayMs: soundDelayMs }))
    }
  }

  begin(scenario: LiveTestScenario, begun: Begun = {}): Promise<Tested> {
    const { tells = true, camera = CAMERA, soundDial = true, soundWaits = false } = begun
    let toPictures: Heard | null = null
    if (begun.servesHighAfterMs !== undefined) {
      const served = { t: 'profile', stream: 1, served: 'high', codecPath: 'as-is', reduced: null }
      this.clock.after(begun.servesHighAfterMs, () => toPictures?.(JSON.stringify(served)))
    }
    const { clock, rig } = this
    const ended: LiveHubSide[] = []
    const live: LiveOpener = {
      open: (request) => Promise.resolve(rig.openingOf(request.camera)),
      openSoundOnly: (request) => {
        this.soundAlone.push(request)
        const sound = rig.sounds.get(request.camera)
        if (sound === undefined) {
          return Promise.resolve({ ok: false, refusal: { reason: 'not-found', fallback: false } })
        }
        const opened = { ...OPENED, audio: true }
        return Promise.resolve({ ok: true, opened, sound, release: () => sound.release() })
      },
    }
    let lines = 0
    const dial = (purpose?: ConnectionPurpose): DialCarrier | null => {
      const forSound = purpose === 'sound'
      if (forSound && soundDial === false) return null
      if (forSound && soundDial === 'silent') {
        return () => ({ kind: 'websocket', waitingBytes: 0, send: () => {}, close: () => {} })
      }
      return (events) => {
        lines += 1
        const real = new WebSocketModel(clock, FAST)
        // Each connection has a line of its own: what one loses, the other does not wait for.
        const shaped = shapeCarrier(real, scenario.line, clock, seeded(lines))
        const session = new MediaSession({
          carrier: shaped.carrier,
          limits: { streams: 4 },
          gate: OPEN_GATE,
          live,
          ...(forSound ? { soundAlone: true } : {}),
          logger: rig.logger,
          notRewritten: new NotRewrittenLog(rig.logger),
          clock,
          ...(tells && !forSound
            ? { onStreamEnded: (facts: LiveHubSide) => void ended.push(facts) }
            : {}),
        })
        real.onConfirmed = (total) => shaped.confirmed(total, (all) => session.confirmed(all))
        const line = {
          hand: (text: string) => {
            if (!forSound && text.includes('"setAudio"')) this.setAudio.push(text.includes('true'))
            session.receiveText(text)
          },
          listen: (heard: Heard) => {
            real.onArrived = soundWaits && !forSound ? holdsSoundBack(clock, heard) : heard
            if (!forSound) toPictures = heard
          },
          end: () => session.close('normal'),
        }
        return dialOver(line, shaped)(events)
      }
    }
    const hubSide = (): LiveHubSide | null => ended.at(-1) ?? null
    return runLiveTest({ scenario, camera, accept: ACCEPT, dial, hubSide, clock }).then(
      (report) => ({ report, ended }),
    )
  }

  /** Moves the hub's clock and the timers of the page together, and lets promises settle. */
  async run(ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= STEP_MS) {
      this.clock.advance(STEP_MS)
      await Promise.resolve()
      await Promise.resolve()
      vi.advanceTimersByTime(STEP_MS)
      await Promise.resolve()
      await Promise.resolve()
    }
  }

  /** Until the test is over: it lasts as long as its scenario from the moment it is connected. */
  async test(scenario: LiveTestScenario, begun: Begun = {}): Promise<Tested> {
    let isOver = false
    const tested = this.begin(scenario, begun).finally(() => {
      isOver = true
    })
    await this.run(scenario.durationMs)
    for (let waited = 0; !isOver && waited < CONNECTS_WITHIN_MS; waited += STEP_MS) {
      await this.run(STEP_MS)
    }
    return tested
  }
}

const watching = (line: LiveTestLine, durationMs = 10_000): LiveTestScenario => ({
  watch: 'live-low',
  audio: false,
  durationMs,
  line,
})

// The page's own code runs on the timers of a browser: they move with the clock of the hub here.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a test of the live protocol', () => {
  it("reports both ends of a stream on the line as it is: the hub's side and the receiving one", async () => {
    const { report } = await new TestHub().test(watching(AS_IS))
    expect(LiveTestReportSchema.parse(report)).toEqual(report)
    expect(report.receiving).toMatchObject({ runs: 1, stoodStill: 0, leftOut: 0, ended: null })
    expect(report.receiving.openedMs).toBeLessThan(50)
    expect(report.receiving.pictures).toBeGreaterThan(240)
    expect(report.receiving.pictureLateness?.p95Ms).toBeLessThan(20)
    expect(report.hub).toMatchObject({
      carrier: 'web-socket',
      deviceId: CAMERA,
      stream: 1,
      reason: 'closed by the page',
      stoodStill: 0,
    })
    expect(report.hub?.openMs).toBeGreaterThan(9_900)
    expect(report.timeline.at(-1)).toMatchObject({ side: 'hub', what: 'ended' })
  })

  it('has no hub side where the session tells nobody', async () => {
    const { report } = await new TestHub().test(watching(AS_IS), { tells: false })
    expect(report.hub).toBeNull()
    expect(report.receiving.pictures).toBeGreaterThan(240)
  })

  it('shows on both ends what a slow line does to the stream', async () => {
    const good = await new TestHub().test(watching(AS_IS))
    const slow = await new TestHub().test(watching({ kind: 'slow', kbps: 150, roundTripMs: 80 }))
    expect(slow.report.receiving.pictures).toBeLessThan(good.report.receiving.pictures * 0.8)
    expect(slow.report.receiving.pictureKbps ?? 0).toBeLessThan(170)
    expect(slow.report.receiving.pictureLateness?.p95Ms ?? 0).toBeGreaterThan(200)
    expect(slow.report.hub?.stoodStill ?? 0).toBeGreaterThan(0)
  })

  it('lets nothing pass in a hole, and goes on after it', async () => {
    const line: LiveTestLine = { kind: 'hole', afterMs: 3_000, holeMs: 5_000, roundTripMs: 40 }
    const { report } = await new TestHub().test(watching(line, 15_000))
    expect(report.receiving.stoodStill).toBeGreaterThanOrEqual(1)
    expect(report.receiving.stoodStillLongestMs).toBeGreaterThanOrEqual(5_000)
    expect(report.receiving.stoodStillLongestMs).toBeLessThan(8_000)
    const last = report.timeline.findLast(({ what }) => what === 'stood still')
    // From its `open`, which left once the connection was made: a little after the line began.
    expect(last?.atMs ?? 0).toBeGreaterThan(7_900)
    expect(report.receiving.pictures).toBeGreaterThan(150)
  })

  it('makes the line bad for the session of the test only', async () => {
    const hub = new TestHub()
    const slow = hub.begin(watching({ kind: 'slow', kbps: 150, roundTripMs: 80 }))
    const other = hub.begin(watching(AS_IS), { camera: OTHER_CAMERA })
    await hub.run(10_000 + CONNECTS_WITHIN_MS)
    expect((await slow).report.receiving.pictureLateness?.p95Ms ?? 0).toBeGreaterThan(200)
    expect((await other).report.receiving).toMatchObject({ stoodStill: 0, leftOut: 0 })
    expect((await other).report.receiving.pictureLateness?.p95Ms).toBeLessThan(20)
  })

  it("sends the page's acknowledgement the way back of the line, and the rest at once", () => {
    const clock = new FakeClock()
    const real = new WebSocketModel(clock, FAST)
    const shaped = shapeCarrier(real, { kind: 'slow', kbps: 800, roundTripMs: 200 }, clock)
    const heard: string[] = []
    const line = {
      hand: (text: string) => void heard.push(`${text.slice(6, 9)} at ${String(clock.now())}`),
      listen: () => {},
      end: () => void heard.push('ended'),
    }
    const carrier = dialOver(line, shaped)({ message: () => {}, closed: () => {} })
    carrier.send('{"t":"ack","stream":1,"seq":7,"bufferMs":0}')
    carrier.send('{"t":"close","stream":1}')
    clock.advance(100)
    expect(heard).toEqual(['clo at 0', 'ack at 100'])
    carrier.close(1000)
    carrier.send('{"t":"close","stream":1}')
    expect(heard).toEqual(['clo at 0', 'ack at 100', 'ended'])
  })

  it('asks for the sound alone without pictures', () => {
    const sound: LiveTestScenario = { ...watching(AS_IS), watch: 'sound' }
    expect(openOf(sound, CAMERA, ACCEPT)).toMatchObject({ pictures: false, audio: true })
    expect(openOf(watching(AS_IS), CAMERA, ACCEPT)).not.toHaveProperty('pictures')
    expect(openOf({ ...watching(AS_IS), watch: 'live-auto' }, CAMERA, ACCEPT).profile).toBe('auto')
  })
})

/** A line that loses packets and has little room beyond the pictures of the camera. */
const LOSSY: LiveTestLine = { kind: 'lossy', lossPercent: 5, roundTripMs: 80, kbps: 1_600 }
/** 1.4 Mbit/s: a keyframe is fifty packets, a picture five. */
const MAIN: CameraShape = { gop: 50, pictureBytes: 6_000, keyframeBytes: 60_000 }
const listening = (line: LiveTestLine, durationMs = 20_000): LiveTestScenario => ({
  ...watching(line, durationMs),
  audio: true,
})

describe('the sound of a test of the live protocol', () => {
  it('stays beside the pictures on a line that carries it well, and no connection is asked for', async () => {
    const hub = new TestHub()
    const { report } = await hub.test(listening(AS_IS, 10_000))
    expect(LiveTestReportSchema.parse(report)).toEqual(report)
    expect(report.sound).toMatchObject({
      place: 'beside-pictures',
      moves: [],
      connection: 'not-asked',
      apart: null,
    })
    expect(report.sound?.lateSigns).toBeLessThan(3)
    expect(report.sound?.beside.frames).toBeGreaterThan(140)
    expect(report.sound?.beside).toEqual({
      frames: report.receiving.soundFrames,
      holes: report.receiving.soundHoles,
      missingMs: report.receiving.soundMissingMs,
      lateness: report.receiving.soundLateness,
    })
    expect(hub.soundAlone).toEqual([])
  })

  it('moves the sound to a connection of its own where it waits behind the pictures, as a page does', async () => {
    const hub = new TestHub()
    const { report } = await hub.test(listening(AS_IS), { soundWaits: true })
    expect(LiveTestReportSchema.parse(report)).toEqual(report)
    expect(report.sound).toMatchObject({ place: 'own-connection', connection: 'made' })
    // It came sooner there: it stays.
    expect(report.sound?.moves.map(({ to }) => to)).toEqual(['own-connection'])
    expect(report.sound?.lateSigns).toBeGreaterThanOrEqual(3)
    // As a page asks: the sound of the same camera, without pictures, and it wakes nothing.
    expect(hub.soundAlone).toHaveLength(1)
    expect(hub.soundAlone[0]).toMatchObject({ camera: CAMERA, pictures: false, audio: true })
    expect(hub.soundAlone[0]?.start).toEqual({ kind: 'live', intent: 'glance' })
    const moved = report.timeline.find(({ what }) => what === 'sound moved')
    expect(moved).toMatchObject({ side: 'receiving', detail: 'own-connection' })
    const made = report.timeline.find(({ what }) => what === 'sound connection')
    expect(made?.atMs ?? Number.NaN).toBeLessThan(moved?.atMs ?? 0)
    expect(report.timeline.filter(({ what }) => what === 'sound late')).toHaveLength(
      report.sound?.lateSigns ?? -1,
    )
    expect(report.timeline.map(({ atMs }) => atMs)).toEqual(
      report.timeline.map(({ atMs }) => atMs).toSorted((one, other) => one - other),
    )
  })

  it('says what each place brought: the sound is no longer beside the pictures once it moved', async () => {
    const hub = new TestHub()
    const { report } = await hub.test(listening(AS_IS), { soundWaits: true })
    const movedAt = report.sound?.moves[0]?.atMs ?? Number.POSITIVE_INFINITY
    const beside = report.sound?.beside
    const apart = report.sound?.apart
    // The stream with the pictures was told to stop its sound, and did.
    expect(hub.setAudio).toEqual([false])
    expect(beside?.frames).toBeGreaterThan((movedAt / 64) * 0.7)
    expect(beside?.frames).toBeLessThan(movedAt / 64 + 10)
    expect(apart?.frames).toBeGreaterThan(((20_000 - movedAt) / 64) * 0.9)
    // Beside the pictures it waited, a little more or less each time; on its own it does not.
    expect(beside?.lateness?.medianMs).toBeGreaterThan(50)
    expect(apart?.lateness).toMatchObject({ medianMs: 0, p95Ms: 0 })
    expect(report.receiving.soundFrames).toBe(beside?.frames)
  })

  it('leaves the sound beside the pictures where no connection for it can be made', async () => {
    const hub = new TestHub()
    const { report } = await hub.test(listening(AS_IS), { soundWaits: true, soundDial: false })
    expect(report.sound).toMatchObject({
      place: 'beside-pictures',
      moves: [],
      connection: 'not-made',
      apart: null,
    })
    expect(report.sound?.lateSigns).toBeGreaterThanOrEqual(3)
    expect(report.sound?.beside.frames).toBeGreaterThan(280)
    expect(hub.soundAlone).toEqual([])
    expect(hub.setAudio).toEqual([])
  })

  it('keeps it beside the pictures on a line that loses packets while it still comes before them', async () => {
    // The hub lets sound pass the pictures that wait: what is late on such a line is the picture.
    const hub = new TestHub(MAIN)
    const { report } = await hub.test(listening(LOSSY))
    expect(report.sound).toMatchObject({ place: 'beside-pictures', moves: [], apart: null })
    expect(report.sound?.lateSigns).toBeLessThan(3)
    const sound = report.sound?.beside.lateness?.medianMs ?? Number.NaN
    expect(sound).toBeGreaterThan(0)
    expect(sound).toBeLessThan(report.receiving.pictureLateness?.medianMs ?? 0)
  })

  it('gives the sound back where its own connection brings it no sooner: the line was not the cause', async () => {
    // The camera itself is late with its sound, on a line that loses nothing.
    const hub = new TestHub(LOW, 400)
    const { report } = await hub.test(listening(AS_IS, 30_000))
    expect(report.sound?.moves.map(({ to }) => to)).toEqual(['own-connection', 'beside-pictures'])
    expect(report.sound).toMatchObject({ place: 'beside-pictures', connection: 'made' })
    expect(hub.setAudio).toEqual([false, true])
    // It never stopped: the time it came by the other connection is no hole beside the pictures.
    expect(report.sound?.beside).toMatchObject({ holes: 0, missingMs: 0 })
    expect(report.sound?.apart).toMatchObject({ holes: 0, missingMs: 0 })
    expect(report.receiving).toMatchObject({ soundHoles: 0, soundMissingMs: 0 })
  })

  it('opens its sound anew where the hub serves the pictures as another quality, as a page does', async () => {
    const hub = new TestHub()
    const { report } = await hub.test(listening(AS_IS, 25_000), {
      soundWaits: true,
      servesHighAfterMs: 12_000,
    })
    // The hub would keep a second stream of the camera for the sound alone: the page asks again.
    expect(hub.soundAlone.map(({ profile }) => profile)).toEqual(['low', 'high'])
    expect(report.sound?.moves.map(({ to }) => to)).toEqual([
      'own-connection',
      'beside-pictures',
      'own-connection',
    ])
    expect(report.sound?.moves[1]?.atMs).toBeGreaterThan(12_000)
    expect(report.sound).toMatchObject({ place: 'own-connection', connection: 'made' })
    expect(report.sound?.apart).toMatchObject({ holes: 0, missingMs: 0 })
    expect(report.sound?.beside).toMatchObject({ holes: 0, missingMs: 0 })
  })

  it('says that the connection for the sound was still being made where the test ended before it answered', async () => {
    const hub = new TestHub()
    const { report } = await hub.test(listening(AS_IS, 6_000), {
      soundWaits: true,
      soundDial: 'silent',
    })
    expect(LiveTestReportSchema.parse(report)).toEqual(report)
    expect(report.sound).toMatchObject({
      place: 'beside-pictures',
      moves: [],
      connection: 'being-made',
      apart: null,
    })
  })

  it('has no travel to report for a test without sound, or of the sound alone', async () => {
    const silent = await new TestHub().test(watching(AS_IS))
    expect(silent.report.sound).toBeNull()
    const alone = await new TestHub().test({ ...listening(AS_IS, 10_000), watch: 'sound' })
    expect(alone.report.sound).toBeNull()
    expect(alone.report.receiving.soundFrames).toBeGreaterThan(100)
  })

  it('reports that the hub was not reached where no connection can be made at all', async () => {
    const clock = new FakeClock()
    const tested = runLiveTest({
      scenario: listening(AS_IS),
      camera: CAMERA,
      accept: ACCEPT,
      dial: () => null,
      clock,
    })
    const report = await tested
    expect(LiveTestReportSchema.parse(report)).toEqual(report)
    expect(report).toMatchObject({ followedMs: 0, sound: null, hub: null })
    expect(report.receiving.openedMs).toBeNull()
    expect(report.timeline).toEqual([
      { atMs: 0, side: 'receiving', what: 'no connection', detail: 'insecure-address' },
    ])
  })
})

describe('the line of a test', () => {
  const lineOf = (line: LiveTestLine, random = 0.5): { line: ShapedLine; clock: FakeClock } => {
    const clock = new FakeClock()
    return { line: new ShapedLine(line, clock, () => random), clock }
  }

  it('carries one byte after the other at its speed, and half the way there and back', () => {
    const { line } = lineOf({ kind: 'slow', kbps: 800, roundTripMs: 100 })
    expect(line.carries(10_000)).toBe(100 + 50)
    // Behind the first.
    expect(line.carries(10_000)).toBe(200 + 50)
  })

  it('holds what would leave in its hole until the hole is over, in order', () => {
    const { line, clock } = lineOf({ kind: 'hole', afterMs: 1_000, holeMs: 5_000, roundTripMs: 0 })
    expect(line.carries(1_000)).toBe(0)
    clock.advance(2_000)
    expect(line.carries(1_000)).toBe(4_000)
    clock.advance(1_000)
    expect(line.carries(1_000)).toBe(3_000)
    clock.advance(3_500)
    expect(line.carries(1_000)).toBe(0)
  })

  it('falls to its second speed when the time has come', () => {
    const line: LiveTestLine = {
      kind: 'dropping',
      fromKbps: 8_000,
      toKbps: 800,
      afterMs: 1_000,
      roundTripMs: 0,
    }
    const { line: shaped, clock } = lineOf(line)
    expect(shaped.carries(10_000)).toBe(10)
    clock.advance(1_000)
    expect(shaped.carries(10_000)).toBe(100)
  })

  it('tells what arrived as late as the way back of the line makes it', () => {
    const clock = new FakeClock()
    const real = new WebSocketModel(clock, FAST)
    const shaped = shapeCarrier(real, { kind: 'slow', kbps: 8_000, roundTripMs: 200 }, clock)
    const told: number[] = []
    shaped.confirmed(500, (total) => void told.push(total))
    clock.advance(99)
    expect(told).toEqual([])
    clock.advance(1)
    expect(told).toEqual([500])
  })
})
