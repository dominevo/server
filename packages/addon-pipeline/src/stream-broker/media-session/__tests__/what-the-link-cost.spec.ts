/**
 * Pictures a live stream leaves out count as lost when the link was behind, and only then: what the
 * page owes does not tell (D1316).
 */
import { describe, expect, it } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { LinkMeter } from '../link-meter.js'
import { type LivePicture, LiveStream } from '../live-stream.js'
import { MediaScheduler } from '../scheduler.js'
import { FakeClock } from './fixtures/fake-clock.js'
import { SIXTEEN_MBIT, SyntheticCamera } from './fixtures/synthetic-camera.js'

const STEP_MS = 20

/** One stream whose page never confirms, on a connection that confirms for as long as it is told to. */
function unconfirmed() {
  const clock = new FakeClock()
  const meter = new LinkMeter()
  const scheduler = new MediaScheduler(meter, { send: () => true, now: () => clock.now() })
  const said: string[] = []
  const live = new LiveStream({
    stream: 1,
    deviceId: 101,
    lane: scheduler.openLane<LivePicture>(),
    meter,
    clock,
    logger: specLogger(),
    say: (message) => said.push(message.t === 'state' ? message.state : message.t),
    end: ({ detail }) => {
      throw new Error(detail)
    },
    onNotRewritten: () => {},
  })
  const camera = new SyntheticCamera(clock, { ...SIXTEEN_MBIT, gop: 500 }, 5)
  live.attach((handlers) => camera.attach(handlers))
  const run = (ms: number, arrives: boolean): void => {
    for (let left = ms; left > 0; left -= STEP_MS) {
      clock.advance(STEP_MS)
      // What is handed over next is on its way until the next step.
      if (arrives && meter.confirmed(meter.handedBytes, clock.now())) scheduler.pump()
    }
  }
  const standsStill = (): boolean => said.at(-1) === 'loading'
  /** @returns how long it took. */
  const untilItStandsStill = (arrives: boolean): number => {
    const from = clock.now()
    while (!standsStill() && clock.now() - from < 5_000) run(STEP_MS, arrives)
    expect(standsStill()).toBe(true)
    return clock.now() - from
  }
  return { live, run, untilItStandsStill }
}

describe('what a stream leaves out while its page confirms nothing', () => {
  it('is not lost when everything that was sent has arrived', () => {
    const { live, run, untilItStandsStill } = unconfirmed()
    untilItStandsStill(true)
    run(1_000, true)
    expect(live.delivery.totals.lost).toBe(0)
    expect(live.close()['dropped']).toBeGreaterThan(20)
  })

  it('is lost when the link is behind, with all that waited until then', () => {
    const { live, run, untilItStandsStill } = unconfirmed()
    run(400, true)
    expect(untilItStandsStill(false)).toBeGreaterThan(500)
    const { lost } = live.delivery.totals
    expect(lost).toBeGreaterThan(10)
    expect(live.close()['dropped']).toBe(lost)
  })

  it('is lost from the moment on at which the link is behind too', () => {
    const { live, run, untilItStandsStill } = unconfirmed()
    run(1_300, true)
    // What was sent last has not had its half second yet.
    expect(untilItStandsStill(false)).toBeLessThan(500)
    expect(live.delivery.totals.lost).toBe(0)
    run(1_000, false)
    const { lost } = live.delivery.totals
    expect(lost).toBeGreaterThan(5)
    expect(live.close()['dropped']).toBeGreaterThan(lost)
  })
})
