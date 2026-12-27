/**
 * The JPEG transport through the manager: acquire -> argv -> splitter -> plane,
 * with a fake spawn in place of ffmpeg. `createJpegChild` is NOT overridden, so
 * `JpegFrameChild` and its argv run for real.
 */
import { CameraStreamSchema, type IScopedLogger, type ProfileSlot } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'

import { FakeFfmpegChild, makeSpawnFn } from '../../../__tests__/support/spawn-fake-child.js'
import { JpegLiveRefusedError } from '../../jpeg-live/jpeg-live-errors.js'
import { JPEG_LIVE_MAX_CHILDREN_PER_NODE } from '../../jpeg-live/jpeg-live-limits.js'
import {
  EgressTranscodeManager,
  type EgressTranscodeManagerOptions,
  type JpegAdmission,
  type JpegFrameRequest,
} from '../egress-transcode-manager.js'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd9])

/** Emits one JPEG as soon as it is spawned, as a producing ffmpeg would. */
class JpegFakeChild extends FakeFfmpegChild {
  constructor() {
    super(false)
    queueMicrotask(() => this.stdout.write(JPEG))
  }
}

function logger(): IScopedLogger {
  const log: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => log,
    withTags: () => log,
  }
  return log
}

const SLOT_LOW: ProfileSlot = {
  deviceId: 101,
  profile: 'low',
  brokerId: '101/low',
  sourceCamStreamId: 'native:sub',
  status: 'streaming',
}

function harness(over: Partial<EgressTranscodeManagerOptions> = {}) {
  const children: JpegFakeChild[] = []
  const argvs: string[][] = []
  const log = logger()
  const manager = new EgressTranscodeManager({
    logger: log,
    cameraStreamLookup: (deviceId) => [
      CameraStreamSchema.parse({
        camStreamId: 'native:sub',
        deviceId,
        kind: 'pull-rtsp',
        url: 'rtsp://cam/sub',
        codec: 'h264',
        resolution: { width: 640, height: 360 },
      }),
    ],
    profileSlots: (deviceId) => [{ ...SLOT_LOW, deviceId, brokerId: `${String(deviceId)}/low` }],
    resolveProfileSource: () => 'native:sub',
    rtspEntryLookup: (brokerId) => ({ url: `rtsp://127.0.0.1:8554/tok-${brokerId}` }),
    ffmpegConfig: () => ({ binaryPath: 'ffmpeg', hwAccel: 'copy', threadCount: 0 }),
    resolveDecodeHwAccel: async (_deviceId, override) => override ?? 'vaapi',
    acquireChannel: () => ({
      restreamer: { pushPacket: () => {} },
      consumerUrl: 'rtsp://127.0.0.1:8554/unused',
      release: () => {},
    }),
    releaseGraceMs: 0,
    spawnFn: makeSpawnFn({ spawnArgs: argvs }, () => {
      const child = new JpegFakeChild()
      children.push(child)
      return child
    }),
    ...over,
  })
  return { manager, children, argvs, log }
}

const request = (over: Partial<JpegFrameRequest> = {}): JpegFrameRequest => ({
  deviceId: 101,
  slot: 'low',
  width: 320,
  fps: 2,
  liveIntent: false,
  ...over,
})

describe('acquireJpegFrames', () => {
  it('spawns ONE mjpeg child with the fps, the scale and the pipe sink', async () => {
    const h = harness()
    const handle = await h.manager.acquireJpegFrames(request())
    const argv = h.argvs[0]!.join(' ')
    expect(argv).toContain("fps=2,scale='min(320,iw)':-2")
    expect(argv).toContain('-c:v mjpeg')
    expect(h.argvs[0]!.slice(-3)).toEqual(['-f', 'image2pipe', 'pipe:1'])
    expect(handle.plane.latest()?.data).toEqual(JPEG)
    // Pictures for a dashboard may run for ever: the brake of live conversions does not wait for them.
    expect(h.manager.liveConversionCount()).toBe(0)
  })

  it('SHARES the child between two consumers of the same (device, slot, width, fps)', async () => {
    const h = harness()
    const [a, b] = await Promise.all([
      h.manager.acquireJpegFrames(request()),
      h.manager.acquireJpegFrames(request()),
    ])
    expect(h.children).toHaveLength(1)
    expect(a.plane).toBe(b.plane)
    expect(a.pipelineKey).toBe(b.pipelineKey)
  })

  it('gives another width or another camera its own child', async () => {
    const h = harness()
    const a = await h.manager.acquireJpegFrames(request())
    const b = await h.manager.acquireJpegFrames(request({ width: 640 }))
    const c = await h.manager.acquireJpegFrames(request({ deviceId: 202 }))
    expect(h.children).toHaveLength(3)
    expect(new Set([a.pipelineKey, b.pipelineKey, c.pipelineKey]).size).toBe(3)
  })

  it('keeps the child until the LAST consumer releases, then kills it', async () => {
    const h = harness()
    const a = await h.manager.acquireJpegFrames(request())
    await h.manager.acquireJpegFrames(request())
    await h.manager.release({ pipelineKey: a.pipelineKey })
    await new Promise((r) => setTimeout(r, 10))
    expect(h.children[0]!.killed).toBe(false)
    await h.manager.release({ pipelineKey: a.pipelineKey })
    await new Promise((r) => setTimeout(r, 10))
    expect(h.children[0]!.killed).toBe(true)
  })

  it('ends the plane when the child dies, so a parked poller is told', async () => {
    const h = harness()
    const handle = await h.manager.acquireJpegFrames(request())
    const parked = handle.plane.waitForNext(handle.plane.latest()?.seq ?? 0, 5000)
    h.children[0]!.emit('exit', 1, null)
    expect(await parked).toMatchObject({ kind: 'ended' })
  })

  it('does not spawn when the admission gate refuses, and logs it against the device', async () => {
    const refusal: JpegAdmission = { admit: false, reason: 'battery-asleep', detail: 'asleep' }
    const h = harness({ jpegAdmission: async () => refusal })
    await expect(h.manager.acquireJpegFrames(request())).rejects.toMatchObject({
      reason: 'battery-asleep',
    })
    expect(h.children).toHaveLength(0)
    expect(h.log.warn).toHaveBeenCalledWith(
      'jpeg live: refused',
      expect.objectContaining({ tags: { deviceId: 101 } }),
    )
  })

  it('passes the live intent to the admission gate and keeps it out of the sharing key', async () => {
    const seen: boolean[] = []
    const h = harness({
      jpegAdmission: async (input) => {
        seen.push(input.liveIntent)
        return { admit: true }
      },
    })
    const a = await h.manager.acquireJpegFrames(request({ liveIntent: true }))
    const b = await h.manager.acquireJpegFrames(request({ liveIntent: false }))
    expect(seen).toEqual([true])
    expect(a.pipelineKey).toBe(b.pipelineKey)
  })

  it('refuses a device with no slot assigned, naming no-source', async () => {
    const h = harness({ profileSlots: () => [] })
    const failure = await h.manager.acquireJpegFrames(request()).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(JpegLiveRefusedError)
    expect(failure).toMatchObject({ reason: 'no-source' })
  })

  it('logs the acquire with the device tag', async () => {
    const h = harness()
    await h.manager.acquireJpegFrames(request())
    expect(h.log.info).toHaveBeenCalledWith(
      'jpeg live: started',
      expect.objectContaining({ tags: { deviceId: 101 } }),
    )
  })

  describe('the ffmpeg budget', () => {
    it('refuses a third child for one device, naming capacity, and logs it against the device', async () => {
      const h = harness()
      await h.manager.acquireJpegFrames(request({ width: 160 }))
      await h.manager.acquireJpegFrames(request({ width: 240 }))
      const failure = await h.manager
        .acquireJpegFrames(request({ width: 320 }))
        .catch((e: unknown) => e)
      expect(failure).toMatchObject({ reason: 'capacity' })
      expect(h.children).toHaveLength(2)
      expect(h.log.warn).toHaveBeenCalledWith(
        'jpeg live: refused',
        expect.objectContaining({ tags: { deviceId: 101 } }),
      )
      // A third consumer of an EXISTING key is not a new child.
      await h.manager.acquireJpegFrames(request({ width: 160 }))
      expect(h.children).toHaveLength(2)
    })

    it('refuses a child beyond the node budget, and frees the slot on release', async () => {
      const h = harness()
      const held: string[] = []
      for (let device = 1; device <= JPEG_LIVE_MAX_CHILDREN_PER_NODE; device += 1) {
        held.push((await h.manager.acquireJpegFrames(request({ deviceId: device }))).pipelineKey)
      }
      expect(h.children).toHaveLength(JPEG_LIVE_MAX_CHILDREN_PER_NODE)
      const failure = await h.manager
        .acquireJpegFrames(request({ deviceId: 99 }))
        .catch((e: unknown) => e)
      expect(failure).toMatchObject({ reason: 'capacity' })
      expect(h.log.warn).toHaveBeenCalledWith(
        'jpeg live: refused',
        expect.objectContaining({ tags: { deviceId: 99 } }),
      )
      await h.manager.release({ pipelineKey: held[0]! })
      await new Promise((r) => setTimeout(r, 10))
      await h.manager.acquireJpegFrames(request({ deviceId: 99 }))
      expect(h.children).toHaveLength(JPEG_LIVE_MAX_CHILDREN_PER_NODE + 1)
    })

    it('counts children still STARTING, so a burst cannot overshoot the cap', async () => {
      const h = harness()
      const results = await Promise.allSettled(
        [160, 240, 320, 480].map((width) => h.manager.acquireJpegFrames(request({ width }))),
      )
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2)
      expect(h.children).toHaveLength(2)
    })
  })
})
