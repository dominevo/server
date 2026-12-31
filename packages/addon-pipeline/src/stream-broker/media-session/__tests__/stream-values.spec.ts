/**
 * The values of a camera on the timeline of its live stream (planning#1769): the tracked frames are
 * placed and measured over a whole session, with real messages and a clock moved by hand.
 */
import { describe, expect, it } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { BusValueFeed } from '../value-feed.js'
import { HOME, linesOf, SessionRig } from './fixtures/session-rig.js'
import { LOW, SyntheticCamera } from './fixtures/synthetic-camera.js'
import { TrackedFrameBus } from './fixtures/tracked-frame-bus.js'

const OFFSET_LINE = 'media stream value offset'

function values() {
  const source = new TrackedFrameBus()
  const logger = specLogger()
  return { source, logger, feed: new BusValueFeed({ eventBus: source.bus, logger }) }
}

const numberOf = (value: unknown): number => (typeof value === 'number' ? value : Number.NaN)

/** Three seconds of a camera whose tracked frames stand 200 ms behind, ten a second. */
async function watch(
  rig: SessionRig,
  source: TrackedFrameBus | null,
  node = 'agent-7',
): Promise<void> {
  await rig.open(1, 104, new SyntheticCamera(rig.clock, LOW, 10))
  for (let frame = 0; frame < 30; frame += 1) {
    await rig.run(100)
    const capturedAt = rig.clock.wallNow() - 200
    source?.tracked(104, { capturedAt, runnerNodeId: node })
    // Another camera, which nobody watches here.
    source?.tracked(105, { capturedAt: capturedAt - 5_000, runnerNodeId: node })
  }
}

describe('the values of a live stream', () => {
  it('says in one line, when the stream ends, how far the tracked frames stood behind its pictures', async () => {
    const { source, feed } = values()
    const rig = new SessionRig('web-socket', HOME, { values: feed })

    await watch(rig, source)
    expect(rig.lines(OFFSET_LINE)).toEqual([])
    rig.session.close('normal')

    const lines = rig.lines(OFFSET_LINE)
    expect(lines).toHaveLength(1)
    const [{ deviceId, meta }] = [lines[0]!]
    expect(deviceId).toBe(104)
    expect(meta).toMatchObject({
      stream: 1,
      run: 1,
      runnerNodeId: 'agent-7',
      values: 30,
      ahead: 0,
      beforeRun: 0,
      unstamped: 0,
    })
    // The newest picture is at most one step of the camera old when a value comes.
    expect(numberOf(meta['behindMedianMs'])).toBeGreaterThan(160)
    expect(numberOf(meta['behindMedianMs'])).toBeLessThanOrEqual(200)
    expect(numberOf(meta['behindMaxMs'])).toBeLessThanOrEqual(200)
    // Seconds into a run, the clock of the pictures and the start of the run say the same.
    expect(Math.abs(numberOf(meta['sinceRunMedianMs']))).toBeLessThanOrEqual(1)
  })

  it('subscribes when the first run of a stream begins and gives the subscription back when it ends', async () => {
    const { source, feed, logger } = values()
    const rig = new SessionRig('web-socket', HOME, { values: feed })
    expect(source.held).toBe(0)

    await watch(rig, source)
    expect([source.subscribed, source.held]).toEqual([1, 1])
    rig.session.close('normal')

    expect(source.held).toBe(0)
    expect(linesOf(logger, 'media value feed closed')).toMatchObject([
      { meta: { delivered: 60, used: 30 } },
    ])
  })

  it('subscribes to nothing for a stream that shows no picture yet', async () => {
    const { source, feed } = values()
    const rig = new SessionRig('web-socket', HOME, { values: feed, runs: false })

    await rig.open(1, 104, new SyntheticCamera(rig.clock, LOW))
    await rig.run(1_000)

    expect(rig.said('run')).toEqual([])
    expect(source.subscribed).toBe(0)
  })

  it('shares one subscription between two connections', async () => {
    const { source, feed } = values()
    const first = new SessionRig('web-socket', HOME, { values: feed })
    const second = new SessionRig('data-channel', HOME, { values: feed })

    await watch(first, source)
    await watch(second, null)
    expect([source.subscribed, source.held]).toEqual([1, 1])

    first.session.close('normal')
    expect(source.held).toBe(1)
    second.session.close('normal')
    expect(source.held).toBe(0)
  })

  it('measures a new run by its own clock, and says the one before under its own number', async () => {
    const { source, feed } = values()
    const rig = new SessionRig('web-socket', HOME, { values: feed })
    const camera = new SyntheticCamera(rig.clock, LOW, 10)
    await rig.open(1, 104, camera)
    await rig.run(500)
    source.tracked(104, { capturedAt: rig.clock.wallNow() - 100, runnerNodeId: 'hub' })

    // The source is dialed again: other pictures, another clock, and frames that come later.
    camera.restart()
    await rig.run(500)
    expect(rig.said('run').map(({ run }) => run)).toEqual([1, 2])
    source.tracked(104, { capturedAt: rig.clock.wallNow() - 600, runnerNodeId: 'hub' })
    rig.session.close('normal')

    const lines = rig.lines(OFFSET_LINE).map(({ meta }) => meta)
    expect(lines.map((meta) => [meta['run'], meta['values']])).toEqual([
      [1, 1],
      [2, 1],
    ])
    expect(numberOf(lines[0]?.['behindMedianMs'])).toBeLessThanOrEqual(100)
    // Older than the run it arrives in.
    expect(lines[1]).toMatchObject({ beforeRun: 1 })
    expect(numberOf(lines[1]?.['behindMedianMs'])).toBeGreaterThan(500)
  })

  it('sends the page nothing it was not sent before', async () => {
    const { source, feed } = values()
    const withValues = new SessionRig('web-socket', HOME, { values: feed })
    const without = new SessionRig('web-socket', HOME)

    await watch(withValues, source)
    await watch(without, null)

    expect(withValues.page.texts).toEqual(without.page.texts)
    expect(withValues.page.media.map(({ header }) => header)).toEqual(
      without.page.media.map(({ header }) => header),
    )
  })

  it('writes no offset line and holds no subscription without a feed', async () => {
    const rig = new SessionRig('web-socket', HOME)

    await watch(rig, null)
    rig.session.close('normal')

    expect(rig.lines(OFFSET_LINE)).toEqual([])
  })
})
