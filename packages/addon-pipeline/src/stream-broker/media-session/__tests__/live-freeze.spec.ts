/** A picture that stands still: the page is told when it starts, the log how long it was and why. */
import { describe, expect, it, vi } from 'vitest'
import type { LiveOpener } from '../live-source.js'
import { HOME, OPENED, SessionRig, type CarrierName } from './fixtures/session-rig.js'
import { LOW, SIXTEEN_MBIT, SyntheticCamera } from './fixtures/synthetic-camera.js'

const states = (rig: SessionRig): readonly string[] => rig.said('state').map(({ state }) => state)

describe('a stream that waits for a keyframe', () => {
  const LONG_GOP = { ...LOW, gop: 500 }

  async function frozen(carrier: CarrierName = 'web-socket'): Promise<SessionRig> {
    const rig = new SessionRig(carrier, HOME)
    await rig.open(1, 101, new SyntheticCamera(rig.clock, LONG_GOP, 5))
    await rig.run(1_000)
    rig.page.acks = false
    await rig.run(2_000)
    rig.page.acks = true
    return rig
  }

  it('says so at once, and again when the picture moves', async () => {
    const rig = await frozen()
    expect(states(rig)).toEqual(['live', 'loading'])
    expect(rig.said('drop')).toEqual([])
    await rig.run(18_000, 5)
    expect(states(rig)).toEqual(['live', 'loading', 'live'])
    expect(rig.said('drop')).toHaveLength(1)
    const lines = rig.lines('media stream stood still')
    expect(lines).toMatchObject([{ deviceId: 101, meta: { stream: 1, reason: 'page behind' } }])
    expect(lines[0]!.meta['stoodStillMs']).toBeGreaterThan(15_000)
  })

  it('is in the line of its end when the page leaves before that', async () => {
    const rig = await frozen()
    await rig.run(5_000)
    rig.session.close('normal')
    const { meta } = rig.lines('media stream ended')[0]!
    expect(meta).toMatchObject({ stoodStill: 1, stoodStillReason: 'page behind' })
    expect(meta['stoodStillLongestMs']).toBeGreaterThan(5_000)
  })

  it('writes few lines on a link that is always too slow', async () => {
    const rig = new SessionRig('web-socket', { bitsPerSecond: 3_000_000, roundTripMs: 20 })
    await rig.open(1, 101, new SyntheticCamera(rig.clock, SIXTEEN_MBIT, 5))
    await rig.run(60_000)
    expect(rig.said('drop').length).toBeGreaterThan(10)
    expect(rig.lines('media stream stood still').length).toBeLessThanOrEqual(3)
  })
})

describe('live pictures too big to wait', () => {
  it('are given up by their weight, long before their time', async () => {
    const rig = new SessionRig('web-socket', { bitsPerSecond: 10_000_000, roundTripMs: 6 })
    const huge = { gop: 100, keyframeBytes: 2_000_000, pictureBytes: 1_500_000 }
    await rig.open(1, 101, new SyntheticCamera(rig.clock, huge, 1))
    await rig.run(900)
    expect(states(rig)).toEqual(['live', 'loading'])
    rig.session.close('normal')
    expect(rig.lines('media stream ended')[0]!.meta['stoodStillReason']).toBe('too heavy')
  })
})

describe('a source that is dialed again while its first pictures leave', () => {
  it('still says what the attach cost, once', async () => {
    const rig = new SessionRig('web-socket', { bitsPerSecond: 20_000_000, roundTripMs: 6 })
    const camera = new SyntheticCamera(rig.clock, SIXTEEN_MBIT, 30)
    await rig.open(1, 104, camera)
    await rig.run(300)
    expect(rig.said('attach')).toEqual([])
    camera.restart()
    await rig.run(3_000)
    camera.restart()
    await rig.run(3_000)
    expect(rig.said('attach')).toMatchObject([{ source: 'next-keyframe' }])
    const lines = rig.lines('media stream attach').map(({ meta }) => [meta['run'], meta['outcome']])
    expect(lines).toEqual([
      [1, 'interrupted'],
      [2, 'caught up'],
      [3, 'caught up'],
    ])
  })
})

describe('a stream that ends from inside', () => {
  it('while it attaches: the handle that comes back is closed', async () => {
    const close = vi.fn()
    const handle = { phase: 'live' as const, close }
    const opener: LiveOpener = {
      open: () =>
        Promise.resolve({
          ok: true,
          opened: OPENED,
          attach: (handlers) => {
            handlers.onStart(
              {
                run: 1,
                source: 'current-gop',
                codec: 'h264',
                reordering: 'reordered',
                reorderingBasis: 'pictures',
                parameterSets: 'in-band',
              },
              handle,
            )
            return handle
          },
          release: () => {},
        }),
    }
    const rig = new SessionRig('web-socket', HOME, { opener })
    await rig.open(1, 101, new SyntheticCamera(rig.clock, LOW, 5))
    expect(rig.said('ended')).toMatchObject([{ reason: 'failed', fallback: true }])
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('at a picture it cannot read: "ended" is the last word', async () => {
    const broken = Buffer.from([0x67, 0x64])
    const rig = new SessionRig('web-socket', HOME)
    const shape = { ...LOW, setsOf: (gop: number) => (gop === 0 ? undefined : [broken]) }
    await rig.open(1, 101, new SyntheticCamera(rig.clock, shape, 5))
    await rig.run(4_000)
    expect(rig.said('ended')).toMatchObject([{ reason: 'failed' }])
    expect(rig.page.texts.at(-1)?.t).toBe('ended')
    expect(states(rig)).toEqual(['live'])
  })
})
