/**
 * A test of the live protocol on a real session: the report of both ends, and a line that is bad for
 * that session alone (planning#1792).
 *
 * Disarm (each was run): the session not told to tell -> "the hub's side"; the carrier not shaped ->
 * "a slow line", "a hole"; confirmations not delayed -> "as late as the way back"; the hole not held ->
 * "nothing passes"; `pictures: false` left out -> "sound alone".
 * The page's `ack` handed over at once -> "the way back of the line" (run).
 */
import {
  encodeMediaText,
  type LiveHubSide,
  type LiveTestLine,
  type LiveTestReport,
  LiveTestReportSchema,
  type LiveTestScenario,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { WebSocketModel } from '../../media-session/__tests__/fixtures/carrier-models.js'
import { FakeClock } from '../../media-session/__tests__/fixtures/fake-clock.js'
import { OPEN_GATE, SessionRig } from '../../media-session/__tests__/fixtures/session-rig.js'
import { LOW, SyntheticCamera } from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import { MediaSession } from '../../media-session/media-session.js'
import { NotRewrittenLog } from '../../media-session/not-rewritten-log.js'
import { type LiveTestLink, openOf, runLiveTest, saysOver } from '../live-test.js'
import { ShapedLine, shapeCarrier } from '../shaped-line.js'

const CAMERA = 101
const OTHER_CAMERA = 102
const ACCEPT = { yes: ['avc1.640028'], no: [] }
const FAST = { bitsPerSecond: 1_000_000_000, roundTripMs: 0 }
const AS_IS: LiveTestLine = { kind: 'as-is' }

interface Tested {
  readonly report: LiveTestReport
  readonly ended: readonly LiveHubSide[]
}

/** A hub with one camera, and a test on a connection of its own. */
class TestHub {
  /** Lends its clock, its logger and its camera's opening; its own session is not used. */
  readonly rig = new SessionRig('web-socket', FAST)
  readonly clock: FakeClock = this.rig.clock

  constructor() {
    for (const camera of [CAMERA, OTHER_CAMERA]) {
      this.rig.cameras.set(camera, new SyntheticCamera(this.clock, LOW))
    }
  }

  /** @param tells `false`: the session is given nobody to tell of its streams. */
  begin(scenario: LiveTestScenario, tells = true, camera = CAMERA): Promise<Tested> {
    const { clock, rig } = this
    const real = new WebSocketModel(clock, FAST)
    const shaped = shapeCarrier(real, scenario.line, clock, () => 0.5)
    const ended: LiveHubSide[] = []
    const session = new MediaSession({
      carrier: shaped.carrier,
      limits: { streams: 4 },
      gate: OPEN_GATE,
      live: { open: ({ camera }) => Promise.resolve(rig.openingOf(camera)) },
      logger: rig.logger,
      notRewritten: new NotRewrittenLog(rig.logger),
      clock,
      ...(tells ? { onStreamEnded: (facts: LiveHubSide) => void ended.push(facts) } : {}),
    })
    real.onConfirmed = (total) => shaped.confirmed(total, (all) => session.confirmed(all))
    session.receiveText('{"t":"hello","caps":[]}')
    const link: LiveTestLink = {
      say: saysOver(shaped, (message) => session.receiveText(encodeMediaText(message))),
      listen: (heard) => {
        real.onArrived = heard
        return () => {
          real.onArrived = () => {}
        }
      },
    }
    const hubSide = (): LiveHubSide | null => ended.at(-1) ?? null
    return runLiveTest({ scenario, camera, accept: ACCEPT, link, hubSide, clock }).then(
      (report) => ({ report, ended }),
    )
  }

  async test(scenario: LiveTestScenario, tells = true): Promise<Tested> {
    const tested = this.begin(scenario, tells)
    await this.rig.run(scenario.durationMs + 10, 5)
    return tested
  }
}

const watching = (line: LiveTestLine, durationMs = 10_000): LiveTestScenario => ({
  watch: 'live-low',
  audio: false,
  durationMs,
  line,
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
    const { report } = await new TestHub().test(watching(AS_IS), false)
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
    expect(last?.atMs ?? 0).toBeGreaterThan(8_000)
    expect(report.receiving.pictures).toBeGreaterThan(150)
  })

  it('makes the line bad for the session of the test only', async () => {
    const hub = new TestHub()
    const slow = hub.begin(watching({ kind: 'slow', kbps: 150, roundTripMs: 80 }))
    const other = hub.begin(watching(AS_IS), true, OTHER_CAMERA)
    await hub.rig.run(10_010, 5)
    expect((await slow).report.receiving.pictureLateness?.p95Ms ?? 0).toBeGreaterThan(200)
    expect((await other).report.receiving).toMatchObject({ stoodStill: 0, leftOut: 0 })
    expect((await other).report.receiving.pictureLateness?.p95Ms).toBeLessThan(20)
  })

  it("sends the page's acknowledgement the way back of the line, and the rest at once", () => {
    const clock = new FakeClock()
    const real = new WebSocketModel(clock, FAST)
    const shaped = shapeCarrier(real, { kind: 'slow', kbps: 800, roundTripMs: 200 }, clock)
    const heard: string[] = []
    const say = saysOver(shaped, ({ t }) => void heard.push(`${t} at ${String(clock.now())}`))
    say({ t: 'ack', stream: 1, seq: 7, bufferMs: 0 })
    say({ t: 'close', stream: 1 })
    clock.advance(100)
    expect(heard).toEqual(['close at 0', 'ack at 100'])
  })

  it('asks for the sound alone without pictures', () => {
    const sound: LiveTestScenario = { ...watching(AS_IS), watch: 'sound' }
    expect(openOf(sound, CAMERA, ACCEPT)).toMatchObject({ pictures: false, audio: true })
    expect(openOf(watching(AS_IS), CAMERA, ACCEPT)).not.toHaveProperty('pictures')
    expect(openOf({ ...watching(AS_IS), watch: 'live-auto' }, CAMERA, ACCEPT).profile).toBe('auto')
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
