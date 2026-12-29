/** Filler shows what the link carries, and nothing that a page waits for pays for it (D1316). */
import { describe, expect, it } from 'vitest'
import { CHANNEL_BUFFER_MAX_BYTES } from '../../media-channel/limits.js'
import { SOCKET_BUFFER_MAX_BYTES } from '../../media-socket/limits.js'
import { DataChannelModel, WebSocketModel } from './fixtures/carrier-models.js'
import { FakeClock } from './fixtures/fake-clock.js'
import { LinkMeter } from '../link-meter.js'
import { LinkProbe } from '../link-probe.js'
import { MediaScheduler } from '../scheduler.js'

const MODELS = { 'web-socket': WebSocketModel, 'data-channel': DataChannelModel } as const

function rig(kind: keyof typeof MODELS, kbps: number, roundTripMs: number) {
  const clock = new FakeClock()
  const carrier = new MODELS[kind](clock, { bitsPerSecond: kbps * 1000, roundTripMs })
  const meter = new LinkMeter()
  const scheduler = new MediaScheduler(meter, {
    now: () => clock.now(),
    send: (message) => {
      carrier.send(message)
      return true
    },
  })
  const probe = new LinkProbe(meter, scheduler, clock)
  carrier.onConfirmed = (total) => {
    if (!meter.confirmed(total, clock.now())) return
    probe.confirmed()
    scheduler.pump()
  }
  const ask = (wantedKbps: number) => {
    const answers: { readonly kbps: number; readonly at: number }[] = []
    const cancel = probe.ask({
      stream: 1,
      wantedKbps,
      done: (measured) => answers.push({ kbps: measured, at: clock.now() }),
    })
    return { answers, cancel }
  }
  return { clock, carrier, meter, scheduler, ask }
}

describe('the probe of a link', () => {
  it.each([
    ['web-socket', 10_000, 20],
    ['web-socket', 10_000, 200],
    ['data-channel', 10_000, 20],
    ['data-channel', 10_000, 200],
    ['web-socket', 1_000, 80],
    ['data-channel', 1_000, 80],
  ] as const)('%s of %d kbit/s and %d ms: what it carries, within a tenth', (kind, kbps, ms) => {
    const { clock, ask } = rig(kind, kbps, ms)
    const { answers } = ask(kbps * 2)
    clock.advance(3_000)
    expect(answers).toHaveLength(1)
    expect(answers[0]?.kbps).toBeGreaterThan(kbps * 0.88)
    expect(answers[0]?.kbps).toBeLessThanOrEqual(kbps)
    expect(answers[0]?.at).toBeLessThanOrEqual(2_000)
  })

  it('stops as soon as enough is proven', () => {
    const { clock, ask, meter } = rig('web-socket', 100_000, 10)
    const { answers } = ask(3_000)
    clock.advance(3_000)
    expect(answers[0]?.kbps).toBeGreaterThanOrEqual(3_000)
    expect(answers[0]?.at).toBeLessThan(300)
    const { handedBytes } = meter
    clock.advance(3_000)
    expect(meter.handedBytes).toBe(handedBytes)
  })

  it('a link that takes all the filler before it was measured is a fast one', () => {
    const { clock, scheduler, ask } = rig('web-socket', 1_000_000, 2)
    const { answers } = ask(9_000)
    // Once the filler is used up the stream is all there is, and says nothing about the link.
    clock.advance(400)
    for (let at = 0; at < 1_500; at += 40) {
      scheduler.text('x'.repeat(1_000))
      clock.advance(40)
    }
    expect(answers[0]?.kbps).toBeGreaterThan(100_000)
    expect(answers[0]?.at).toBeLessThan(200)
  })

  it.each([
    ['web-socket', 2],
    ['data-channel', 2],
    ['web-socket', 200],
    ['data-channel', 200],
  ] as const)('never has more on its way than a carrier takes: %s, %d ms', (kind, ms) => {
    const { clock, meter, ask } = rig(kind, 1_000_000, ms)
    const { answers } = ask(1_000_000)
    let most = 0
    for (let at = 0; at < 3_000; at += 1) {
      clock.advance(1)
      most = Math.max(most, meter.unconfirmedBytes)
    }
    expect(most).toBeGreaterThan(256 * 1024)
    expect(most).toBeLessThan(Math.min(SOCKET_BUFFER_MAX_BYTES, CHANNEL_BUFFER_MAX_BYTES))
    expect(answers).toHaveLength(1)
  })

  it('text overtakes it: it waits for one round trip of filler at most', () => {
    const { clock, carrier, scheduler, ask } = rig('web-socket', 10_000, 50)
    ask(50_000)
    clock.advance(180)
    const asked = clock.now()
    let arrived = Infinity
    carrier.onArrived = (message) => {
      if (typeof message === 'string') arrived = Math.min(arrived, clock.now())
    }
    scheduler.text('now')
    clock.advance(1_000)
    // Half a round trip of the path, and the queue.
    expect(arrived - asked).toBeLessThan(25 + 50 + 30)
  })

  it('one after the other, and one that is taken back is not answered', () => {
    const { clock, ask } = rig('web-socket', 10_000, 20)
    const first = ask(20_000)
    const second = ask(20_000)
    const third = ask(20_000)
    second.cancel()
    clock.advance(4_000)
    expect(second.answers).toEqual([])
    expect(first.answers).toHaveLength(1)
    // Each of them had the whole link.
    expect(third.answers[0]?.kbps).toBeGreaterThan(8_800)
    expect(third.answers[0]?.at).toBeGreaterThan(first.answers[0]?.at ?? Infinity)
  })

  it('a peer that takes nothing is an answer too', () => {
    const { clock, carrier, ask } = rig('web-socket', 10_000, 20)
    carrier.onConfirmed = () => {}
    const { answers } = ask(3_000)
    clock.advance(2_000)
    expect(answers).toEqual([{ kbps: 0, at: 1_000 }])
  })
})
