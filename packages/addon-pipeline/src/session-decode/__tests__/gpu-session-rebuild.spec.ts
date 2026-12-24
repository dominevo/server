/**
 * The decode worker after a GPU error (D1245): a new device context, a bounded
 * number of times, then the end of the session — and never the old context
 * again. The real worker runs its real loop; only the native binding is a fake,
 * because no test host can lose its GPU on demand.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DecodeWorkerChild } from '../decode-worker-child.js'
import { FILTER_FAILURES_BEFORE_REBUILD, GPU_REBUILD_DELAYS_MS } from '../gpu-session-recovery.js'
import { NativeDisposer } from '../native-disposer.js'
import type { WorkerReply } from '../worker-protocol.js'
import { TEST_LEASE_KNOBS } from './test-lease-knobs.js'

interface FakeDevice {
  readonly id: number
  disposed: boolean
  [Symbol.dispose](): void
}

interface DecoderOptions {
  readonly hardware?: FakeDevice
  readonly rescale?: object
  readonly context: { readonly threadCount: number }
}

/** The one private method a spec has to stand in for: it writes to the parent process. */
interface WorkerInternals {
  send(reply: WorkerReply): void
}

function internalsOf(worker: DecodeWorkerChild): WorkerInternals {
  return worker as unknown as WorkerInternals
}

type LogCallback = (level: number, message: string) => void

const gpu = vi.hoisted(() => ({
  devices: [] as FakeDevice[],
  decoders: [] as DecoderOptions[],
  /** Devices the driver still hands out. */
  devicesLeft: Number.POSITIVE_INFINITY,
  /** Filter calls that throw, by device id. `probe` is the first call of a device. */
  failsOn: (_deviceId: number, _probe: boolean): boolean => false,
  surfaces: (_deviceId: number | null): boolean => true,
  filtersMade: 0,
  onLog: null as LogCallback | null,
  /** Give the running dial one more picture. */
  feed: null as (() => void) | null,
}))

function fakeFrame(hardware: boolean) {
  return {
    width: 64,
    height: 32,
    format: 0,
    pts: null,
    timeBase: null,
    colorSpace: 1,
    colorRange: 1,
    data: [Buffer.alloc(64 * 32 * 3)],
    linesize: [64 * 3],
    isHwFrame: () => hardware,
    free: () => undefined,
  }
}

vi.mock('node-av', () => ({
  Log: {
    setLevel: () => undefined,
    setCallback: (callback: LogCallback) => {
      gpu.onLog = callback
    },
  },
  HardwareContext: {
    create: (): FakeDevice | null => {
      if (gpu.devicesLeft <= 0) return null
      gpu.devicesLeft -= 1
      const device: FakeDevice = {
        id: gpu.devices.length,
        disposed: false,
        [Symbol.dispose]() {
          this.disposed = true
        },
      }
      gpu.devices.push(device)
      return device
    },
  },
  Demuxer: {
    open: async (_url: string, options: { signal: AbortSignal }) => ({
      video: () => ({ index: 0, codecpar: { extradataSize: 1, parseExtradata: () => 0 } }),
      packets: async function* () {
        const { signal } = options
        while (!signal.aborted) {
          await new Promise<void>((resolve) => {
            gpu.feed = resolve
            signal.addEventListener('abort', () => resolve(), { once: true })
          })
          if (!signal.aborted) yield {}
        }
      },
      [Symbol.dispose]: () => undefined,
    }),
  },
  Decoder: {
    create: async (_stream: object, options: DecoderOptions) => {
      gpu.decoders.push(options)
      return {
        frames: async function* (packets: AsyncIterable<object>) {
          for await (const _packet of packets) {
            const wantsSurface = options.hardware !== undefined && options.rescale === undefined
            yield fakeFrame(wantsSurface && gpu.surfaces(options.hardware?.id ?? null))
          }
        },
        [Symbol.dispose]: () => undefined,
      }
    },
  },
  FilterAPI: {
    create: (description: string, options: { hardware: FakeDevice }) => {
      if (options.hardware.disposed) throw new Error('filter on a disposed device')
      gpu.filtersMade += 1
      const probe = description.includes('w=iw:h=ih')
      return {
        processAllSync: () => {
          if (gpu.failsOn(options.hardware.id, probe)) throw new Error('Failed to sync surface')
          return [fakeFrame(false)]
        },
        close: () => undefined,
      }
    },
  },
}))

/** The worker's own statistics interval. */
const METRICS_INTERVAL_MS = 10_000

/** Let the loop take every step that needs no clock. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(0)
}

class Session {
  readonly replies: WorkerReply[] = []
  readonly lines: string[] = []
  readonly worker = new DecodeWorkerChild({ disposer: new NativeDisposer() })

  constructor() {
    vi.spyOn(internalsOf(this.worker), 'send').mockImplementation((reply) => {
      this.replies.push(reply)
    })
    vi.spyOn(this.worker, 'emitStderr').mockImplementation((line) => {
      this.lines.push(line)
    })
  }

  async start(): Promise<void> {
    this.worker.handleMessage({
      kind: 'start',
      source: { restreamUrl: 'rtsp://cam/1', deviceId: 7, codec: 'h265' },
      opts: {},
      lease: TEST_LEASE_KNOBS,
      hwaccel: null,
    })
    await settle()
  }

  async picture(): Promise<void> {
    gpu.feed?.()
    await settle()
  }

  /** One picture pulled and read, the way the runner does it. */
  async readOne(): Promise<'buffer' | 'error' | 'nothing'> {
    this.worker.handleMessage({ kind: 'pull' })
    await this.picture()
    const frame = this.last('frame')
    if (!frame) return 'nothing'
    const before = this.replies.length
    this.worker.handleMessage({ kind: 'toBuffer', frameId: frame.frameId })
    await settle()
    const answer = this.replies.slice(before).find((r) => r.kind === 'buffer' || r.kind === 'error')
    return answer?.kind === 'buffer' || answer?.kind === 'error' ? answer.kind : 'nothing'
  }

  last<K extends WorkerReply['kind']>(kind: K): Extract<WorkerReply, { kind: K }> | undefined {
    return this.replies
      .filter((r): r is Extract<WorkerReply, { kind: K }> => r.kind === kind)
      .at(-1)
  }

  count(kind: WorkerReply['kind']): number {
    return this.replies.filter((r) => r.kind === kind).length
  }
}

describe('decode worker: a GPU error', () => {
  // The worker's imports are memoised: pay them once, outside the fake clock.
  beforeAll(() => new Session().worker.warm())
  beforeEach(() => {
    vi.useFakeTimers()
    gpu.devices = []
    gpu.decoders = []
    gpu.devicesLeft = Number.POSITIVE_INFINITY
    gpu.failsOn = () => false
    gpu.surfaces = () => true
    gpu.filtersMade = 0
    gpu.onLog = null
    gpu.feed = null
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('one failed filter call costs one picture: same device, new filter', async () => {
    const s = new Session()
    await s.start()
    expect(await s.readOne()).toBe('buffer')
    gpu.failsOn = () => true
    expect(await s.readOne()).toBe('error')
    gpu.failsOn = () => false
    const made = gpu.filtersMade
    expect(await s.readOne()).toBe('buffer')
    expect(gpu.filtersMade).toBe(made + 1)
    expect(gpu.devices).toHaveLength(1)
    expect(gpu.decoders).toHaveLength(1)
  })

  it('a run of failures gets a NEW device, and the old one is never used again', async () => {
    const s = new Session()
    await s.start()
    await s.readOne()
    gpu.failsOn = (device) => device === 0
    for (let i = 0; i < FILTER_FAILURES_BEFORE_REBUILD; i += 1) await s.readOne()
    await vi.advanceTimersByTimeAsync(GPU_REBUILD_DELAYS_MS[0] ?? 0)
    await settle()
    expect(gpu.devices.map(({ disposed }) => disposed)).toEqual([true, false])
    expect(gpu.decoders.at(-1)?.hardware).toBe(gpu.devices[1])
    expect(await s.readOne()).toBe('buffer')
    expect(s.count('hardwareFailed')).toBe(0)
    expect(s.lines.filter((line) => line.includes('GPU fault'))).toHaveLength(1)
  })

  it('no decoder is ever made that asks a broken GPU for whole pictures, or the CPU', async () => {
    const s = new Session()
    gpu.failsOn = () => true
    await s.start()
    await driveToTheEnd(s)
    expect(gpu.decoders).toHaveLength(1 + GPU_REBUILD_DELAYS_MS.length)
    for (const decoder of gpu.decoders) {
      expect(decoder.hardware).toBeDefined()
      expect(decoder.rescale).toBeUndefined()
      expect(decoder.context.threadCount).toBe(1)
    }
  })

  it('a GPU that never comes back ends the session, and says so before the pull ends', async () => {
    const s = new Session()
    gpu.failsOn = () => true
    await s.start()
    s.worker.handleMessage({ kind: 'pull' })
    await driveToTheEnd(s)
    const ends = s.replies.filter(({ kind }) => kind === 'hardwareFailed' || kind === 'ended')
    expect(ends).toEqual([
      { kind: 'hardwareFailed', rebuilds: GPU_REBUILD_DELAYS_MS.length },
      { kind: 'ended' },
    ])
    expect(gpu.devices.every(({ disposed }) => disposed)).toBe(true)
    const dials = gpu.decoders.length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(gpu.decoders).toHaveLength(dials)
  })

  it('a driver that hands out no new device spends the same attempts', async () => {
    const s = new Session()
    gpu.failsOn = () => true
    gpu.devicesLeft = 1
    await s.start()
    await driveToTheEnd(s)
    expect(s.last('hardwareFailed')).toEqual({
      kind: 'hardwareFailed',
      rebuilds: GPU_REBUILD_DELAYS_MS.length,
    })
  })

  it('hardware errors with no picture between them get a new device', async () => {
    const s = new Session()
    await s.start()
    await s.readOne()
    for (let i = 0; i < 40; i += 1) gpu.onLog?.(16, 'Failed to sync surface 0x4: 1')
    await vi.advanceTimersByTimeAsync(GPU_REBUILD_DELAYS_MS[0] ?? 0)
    await settle()
    expect(gpu.devices).toHaveLength(2)
  })

  it('damaged pictures are the stream, not the GPU', async () => {
    const s = new Session()
    await s.start()
    for (let i = 0; i < 200; i += 1) gpu.onLog?.(16, 'Could not find ref with POC 13')
    const before = s.lines.length
    await vi.advanceTimersByTimeAsync(METRICS_INTERVAL_MS)
    expect(gpu.devices).toHaveLength(1)
    // One line for all of them, on the statistics the session already writes.
    expect(s.lines.slice(before)).toEqual([expect.stringContaining('missingRefs:200,')])
  })

  it('a decoder that leaves the GPU after working on it is a GPU fault', async () => {
    const s = new Session()
    await s.start()
    await s.readOne()
    gpu.surfaces = (device) => device !== 0
    await s.picture()
    await vi.advanceTimersByTimeAsync(GPU_REBUILD_DELAYS_MS[0] ?? 0)
    await settle()
    expect(gpu.devices).toHaveLength(2)
  })

  it('a stream the hardware never decodes is dialled without the hardware', async () => {
    const s = new Session()
    gpu.surfaces = () => false
    await s.start()
    s.worker.handleMessage({ kind: 'pull' })
    await s.picture()
    expect(gpu.devices.map(({ disposed }) => disposed)).toEqual([true])
    expect(gpu.decoders).toHaveLength(2)
    expect(gpu.decoders[1]?.hardware).toBeUndefined()
    // The pull that was waiting across the new dial is answered.
    expect(s.count('frame')).toBe(0)
    await s.picture()
    expect(s.count('frame')).toBe(1)
    expect(s.count('hardwareFailed')).toBe(0)
  })
})

/** Offer pictures and time until every attempt is spent. */
async function driveToTheEnd(s: Session): Promise<void> {
  for (let i = 0; i <= GPU_REBUILD_DELAYS_MS.length; i += 1) {
    await s.picture()
    await vi.advanceTimersByTimeAsync(Math.max(...GPU_REBUILD_DELAYS_MS))
    await settle()
  }
}
