/**
 * The values of a camera on the timeline of its live stream (planning#1769): the tracked frames are
 * placed and measured over a whole session, with real messages and a clock moved by hand.
 */
import { describe, expect, it } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { busValueSources, type StreamValueSources } from '../stream-values.js'
import { ValueOffsetLog } from '../value-offset-log.js'
import { LINES_AT_ONCE, VALUE_OFFSET_LINE_EVERY_MS } from '../limits.js'
import { HOME, linesOf, openLive, SessionRig } from './fixtures/session-rig.js'
import { LOW, SyntheticCamera } from './fixtures/synthetic-camera.js'
import { TrackedFrameBus } from './fixtures/tracked-frame-bus.js'

const OFFSET_LINE = 'media stream value offset'

/** The values of a process: a bus, and a log that is not the log of any connection. */
function values() {
  const source = new TrackedFrameBus()
  const logger = specLogger()
  const sources = busValueSources({ eventBus: source.bus, logger })
  return { source, logger, sources, offsets: () => linesOf(logger, OFFSET_LINE) }
}

/** The kinds of a feed that a stream which asks for none never watches. */
const NOTHING_ELSE = { watchMotion: () => () => {}, watchSoundWindows: () => () => {} }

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
    const { source, sources, offsets } = values()
    const rig = new SessionRig('web-socket', HOME, { values: sources })

    await watch(rig, source)
    expect(offsets()).toEqual([])
    rig.session.close('normal')

    const lines = offsets()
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
    const { source, sources, logger } = values()
    const rig = new SessionRig('web-socket', HOME, { values: sources })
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
    const { source, sources } = values()
    const rig = new SessionRig('web-socket', HOME, { values: sources, runs: false })

    await rig.open(1, 104, new SyntheticCamera(rig.clock, LOW))
    await rig.run(1_000)

    expect(rig.said('run')).toEqual([])
    expect(source.subscribed).toBe(0)
  })

  it('shares one subscription between two connections', async () => {
    const { source, sources } = values()
    const first = new SessionRig('web-socket', HOME, { values: sources })
    const second = new SessionRig('data-channel', HOME, { values: sources })

    await watch(first, source)
    await watch(second, null)
    expect([source.subscribed, source.held]).toEqual([1, 1])

    first.session.close('normal')
    expect(source.held).toBe(1)
    second.session.close('normal')
    expect(source.held).toBe(0)
  })

  it('measures a new run by its own clock, and says the one before under its own number', async () => {
    const source = new TrackedFrameBus()
    const logger = specLogger()
    const time = { now: (): number => 0 }
    const sources = busValueSources({ eventBus: source.bus, logger, now: () => time.now() })
    const rig = new SessionRig('web-socket', HOME, { values: sources })
    time.now = () => rig.clock.now()
    const camera = new SyntheticCamera(rig.clock, LOW, 10)
    await rig.open(1, 104, camera)
    await rig.run(500)
    source.tracked(104, { capturedAt: rig.clock.wallNow() - 100, runnerNodeId: 'hub' })

    // The source is dialed again: other pictures, another clock, and frames that come later.
    camera.restart()
    await rig.run(VALUE_OFFSET_LINE_EVERY_MS, 20)
    expect(rig.said('run').map(({ run }) => run)).toEqual([1, 2])
    source.tracked(104, { capturedAt: rig.clock.wallNow() - 600, runnerNodeId: 'hub' })
    rig.session.close('normal')

    const lines = linesOf(logger, OFFSET_LINE).map(({ meta }) => meta)
    expect(lines.map((meta) => [meta['run'], meta['values']])).toEqual([
      [1, 1],
      [2, 1],
    ])
    expect(numberOf(lines[0]?.['behindMedianMs'])).toBeLessThanOrEqual(100)
    expect(numberOf(lines[1]?.['behindMedianMs'])).toBeGreaterThan(500)
  })

  it('sends the page nothing it was not sent before', async () => {
    const { source, sources } = values()
    const withValues = new SessionRig('web-socket', HOME, { values: sources })
    const without = new SessionRig('web-socket', HOME)

    await watch(withValues, source)
    await watch(without, null)

    // The welcome names `values` where they are at hand; a stream that asks for none is sent none.
    const besidesWelcome = ({ page }: SessionRig) => page.texts.filter(({ t }) => t !== 'welcome')
    expect(besidesWelcome(withValues)).toEqual(besidesWelcome(without))
    expect(withValues.page.media.map(({ header }) => header)).toEqual(
      without.page.media.map(({ header }) => header),
    )
  })

  it('writes no offset line without the values of a process', async () => {
    const rig = new SessionRig('web-socket', HOME)

    await watch(rig, null)
    rig.session.close('normal')

    expect(rig.lines(OFFSET_LINE)).toEqual([])
  })

  it('does not say an unchanged offset again when the camera is opened again, on this connection or another', async () => {
    const { source, sources, offsets } = values()

    for (const carrier of ['web-socket', 'data-channel', 'web-socket'] as const) {
      const rig = new SessionRig(carrier, HOME, { values: sources })
      await watch(rig, source)
      rig.session.close('normal')
    }

    expect(offsets()).toHaveLength(1)
  })

  it('writes its lines outside what the connection may write: a page that used its lines up still gets them, and they use none up', async () => {
    const { source, sources, offsets } = values()
    const rig = new SessionRig('web-socket', HOME, { values: sources, streams: 1 })
    await rig.open(1, 104, new SyntheticCamera(rig.clock, LOW, 10))
    // A page that asks for more than it may have: every refusal is a line, until none is left.
    for (let stream = 2; stream < 2 + LINES_AT_ONCE + 20; stream += 1) {
      rig.page.say(openLive(stream, 105))
    }
    await rig.run(100)
    const refusedBefore = rig.lines('media stream refused').length
    expect(refusedBefore).toBeLessThan(LINES_AT_ONCE + 20)

    source.tracked(104, { capturedAt: rig.clock.wallNow() - 200, runnerNodeId: 'hub' })
    rig.session.close('normal')

    expect(offsets()).toHaveLength(1)
    expect(rig.lines(OFFSET_LINE)).toEqual([])
  })

  it('a feed that throws when it is asked costs no picture: the stream runs, and it is said once', async () => {
    const logger = specLogger()
    const sources: StreamValueSources = {
      feed: {
        watchTrackedFrames: () => {
          throw new Error('no feed')
        },
        ...NOTHING_ELSE,
      },
      offsetLog: new ValueOffsetLog(logger),
    }
    const rig = new SessionRig('web-socket', HOME, { values: sources })
    const camera = new SyntheticCamera(rig.clock, LOW, 10)

    await rig.open(1, 104, camera)
    await rig.run(500)
    camera.restart()
    await rig.run(500)

    expect(rig.page.refusals).toEqual([])
    expect(rig.said('ended')).toEqual([])
    expect(rig.said('run').map(({ run }) => run)).toEqual([1, 2])
    expect(rig.page.units(1).length).toBeGreaterThan(20)
    expect(
      linesOf(logger, 'media stream values: placing failed, the stream goes on without'),
    ).toEqual([
      { message: expect.any(String), deviceId: 104, meta: { stream: 1, error: 'no feed' } },
    ])
  })

  it('a feed that throws when it is left does not keep the stream from ending as it should', async () => {
    const logger = specLogger()
    const sources: StreamValueSources = {
      feed: {
        watchTrackedFrames: () => () => {
          throw new Error('already left')
        },
        ...NOTHING_ELSE,
      },
      offsetLog: new ValueOffsetLog(logger),
    }
    const rig = new SessionRig('web-socket', HOME, { values: sources })
    const camera = new SyntheticCamera(rig.clock, LOW, 10)
    await rig.open(1, 104, camera)
    await rig.run(200)

    expect(() => rig.session.close('normal')).not.toThrow()

    expect(camera.closed).toBe(true)
    expect(rig.lines('media stream ended')).toMatchObject([{ deviceId: 104 }])
    expect(
      linesOf(logger, 'media stream values: placing failed, the stream goes on without'),
    ).toHaveLength(1)
  })
})
