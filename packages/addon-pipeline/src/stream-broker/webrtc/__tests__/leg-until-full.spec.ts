/** A WebRTC session that starts reduced goes over to the full conversion by itself (D1293). */
import type { EncodedPacket } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { DEVICE, FakeBroker, h264 } from '../../media-socket/__tests__/fixtures/fake-sources.js'
import { LegUntilFull, lowerStreamLeg } from '../leg-until-full.js'
import type { TranscodeEgressLeg } from '../transcode-egress-leg.js'

const packet = (pts: number, keyframe: boolean): EncodedPacket => ({
  ...{ type: 'video', pts, dts: pts, keyframe, codec: 'h264' },
  data: Buffer.from([0, 0, 0, 1, keyframe ? 0x65 : 0x41, 0x88]),
})

/** A leg whose pictures the spec sends. */
class SentLeg implements TranscodeEgressLeg {
  readonly encoder = 'libx264'
  readonly decodeHwAccel = null
  readonly camStreamId: string
  readonly release = vi.fn(async () => {})
  private to: ((packet: EncodedPacket) => void) | null = null

  constructor(readonly pipelineKey: string) {
    this.camStreamId = pipelineKey
  }

  get attached(): boolean {
    return this.to !== null
  }

  attachVideo(onPacket: (packet: EncodedPacket) => void): () => void {
    this.to = onPacket
    return () => {
      this.to = null
    }
  }

  send(pts: number, keyframe = false): void {
    this.to?.(packet(pts, keyframe))
  }
}

function rig() {
  const first = new SentLeg('small')
  const full = new SentLeg('full')
  let comes = (_leg: TranscodeEgressLeg | null): void => {}
  let fails = (_err: Error): void => {}
  let over: AbortSignal | null = null
  const logger = specLogger()
  const leg = new LegUntilFull({
    ...{ deviceId: DEVICE, logger, first },
    full: (signal) => {
      over = signal
      return new Promise((resolve, reject) => {
        comes = resolve
        fails = reject
      })
    },
  })
  const seen: number[] = []
  const detach = leg.attachVideo(({ pts }) => seen.push(pts))
  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
  return {
    ...{ leg, first, full, seen, detach, logger },
    isOver: () => over?.aborted,
    comes: async (what: TranscodeEgressLeg | null) => {
      comes(what)
      await settle()
    },
    fails: async () => {
      fails(new Error('no first packet'))
      await settle()
    },
  }
}

describe('the leg of a session that starts reduced', () => {
  it('goes over at a keyframe of the full conversion, and lets the first one go', async () => {
    const { first, full, seen, comes } = rig()
    first.send(1, true)
    await comes(full)
    full.send(100)
    first.send(2)
    expect(first.release).not.toHaveBeenCalled()
    full.send(101, true)
    first.send(3)
    full.send(102)
    expect(seen).toEqual([1, 2, 101, 102])
    expect(first.attached).toBe(false)
    expect(first.release).toHaveBeenCalledTimes(1)
  })

  it('a full conversion that fails, or never may start, leaves the reduced picture', async () => {
    const failed = rig()
    await failed.fails()
    failed.first.send(1, true)
    expect(failed.seen).toEqual([1])
    expect(failed.logger.warn).toHaveBeenCalledTimes(1)
    const none = rig()
    await none.comes(null)
    none.first.send(1, true)
    expect(none.seen).toEqual([1])
  })

  it.each([
    'before',
    'after',
  ] as const)('a session that ends %s the change releases each of them once', async (when) => {
    const { leg, first, full, seen, detach, comes, isOver } = rig()
    await comes(full)
    if (when === 'after') full.send(1, true)
    detach()
    await leg.release()
    full.send(2, true)
    first.send(3, true)
    expect(seen).toEqual(when === 'after' ? [1] : [])
    expect(isOver()).toBe(true)
    expect(first.release).toHaveBeenCalledTimes(1)
    expect(full.release).toHaveBeenCalledTimes(1)
  })

  it('one that comes when the session is over is let go at once', async () => {
    const { leg, full, detach, comes } = rig()
    detach()
    await leg.release()
    await comes(full)
    expect(full.release).toHaveBeenCalledTimes(1)
    expect(full.attached).toBe(false)
  })
})

describe('a lower stream in the place of a conversion', () => {
  it('starts with a keyframe, and lets go of the source once it is attached', () => {
    const broker = new FakeBroker(h264('4d001e'))
    const release = vi.fn()
    const leg = lowerStreamLeg({
      ...{ camStreamId: 'cam-low', broker, release },
      attribution: { kind: 'webrtc-browser' },
    })
    const packets: EncodedPacket[] = []
    const detach = leg.attachVideo((sent) => packets.push(sent))
    expect(packets).toMatchObject([{ keyframe: true, codec: 'h264', pts: 0 }])
    expect(release).toHaveBeenCalled()
    expect(broker.attached).toEqual(['webrtc-browser'])
    detach()
    expect(broker.attached).toEqual([])
  })
})
