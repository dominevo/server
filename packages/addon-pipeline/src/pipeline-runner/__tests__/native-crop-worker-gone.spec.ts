/**
 * `getNativeCropForDetail` hands the decode session's lease facts to the detail
 * subtree (planning#1437). Without them a miss from a worker that has already
 * stopped is indistinguishable from a late ask, and the dispatcher re-asks the
 * same handle every tick.
 */
import type { FrameHandle } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type NormBbox } from '../detail-subtree.js'
import PipelineRunnerAddon from '../index.js'

const DEVICE_ID = 111
const ROI: NormBbox = { x: 0.4, y: 0.35, w: 0.12, h: 0.2 }

const HANDLE: FrameHandle = {
  shmId: 'csr.dev1437',
  slot: 0,
  seq: 7,
  width: 3840,
  height: 2160,
  format: 'rgb',
  pts: 0,
  byteLength: 3840 * 2160 * 3,
  nodeId: 'hub',
  slotCount: 4,
}

const LEASE = {
  sessionId: 9,
  workerState: 'exited',
  sessionAgeMs: 12_000,
  framesSinceFrame: 3,
  holdFrames: 8,
  outsideHold: false,
  openImages: 0,
} as const

interface Requester {
  (
    bbox: unknown,
    maxWidth?: number,
  ): Promise<{
    kind: 'miss'
    workerReason: string
    lease: typeof LEASE
  }>
  release(): void
  markInferred(): void
  cutTiles(bboxes: readonly unknown[]): void
}

interface Internals {
  onInitialize(): Promise<unknown>
  nativeCropRegistry: { register(handle: FrameHandle, request: Requester, deviceId: number): void }
  getNativeCropForDetail(deviceId: number, handle: FrameHandle, bbox: NormBbox): Promise<unknown>
}

function asInternals(addon: PipelineRunnerAddon): Internals {
  // Single documented type boundary — white-box access, as in `native-crop-age-refusal.spec.ts`.
  return addon as unknown as Internals
}

function makeCtx() {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  const self = {
    ...logger,
    child: vi.fn(function (this: unknown) {
      return this
    }),
    withTags: vi.fn(function (this: unknown) {
      return this
    }),
  }
  return {
    id: 'pipeline-runner',
    logger: self,
    kernel: { localNodeId: 'hub' },
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => {}), getRecent: () => [] },
    api: { pipelineExecutor: { runPipeline: { mutate: vi.fn() } }, streamBroker: {} },
    settings: {
      readAddonStore: vi.fn(async () => ({})),
      writeAddonStore: vi.fn(async () => undefined),
      readDeviceStore: vi.fn(async () => ({})),
      writeDeviceStore: vi.fn(async () => undefined),
      getSection: vi.fn(async () => ({})),
      setSection: vi.fn(async () => undefined),
    },
    fetchDevice: vi.fn(),
  }
}

describe('getNativeCropForDetail carries the lease facts of a miss', () => {
  let addon: PipelineRunnerAddon

  beforeEach(async () => {
    addon = new PipelineRunnerAddon()
    const ctx = makeCtx()
    Object.defineProperty(addon, 'ctx', { value: ctx, configurable: true })
    Object.defineProperty(addon, 'ctxIfReady', { value: ctx, configurable: true })
    await asInternals(addon).onInitialize()
  })

  afterEach(async () => {
    await addon.shutdown().catch(() => {
      /* swallow */
    })
  })

  it('a worker miss reaches the detail subtree WITH its lease', async () => {
    const requester: Requester = Object.assign(
      vi.fn(async () => ({
        kind: 'miss' as const,
        workerReason: 'the decode worker exited',
        lease: LEASE,
      })),
      { release: vi.fn(), markInferred: vi.fn(), cutTiles: vi.fn() },
    )
    asInternals(addon).nativeCropRegistry.register(HANDLE, requester, DEVICE_ID)

    const fetched = await asInternals(addon).getNativeCropForDetail(DEVICE_ID, HANDLE, ROI)

    expect(fetched).not.toBeNull()
    if (fetched === null || typeof fetched !== 'object') throw new Error('expected a miss object')
    expect('miss' in fetched && fetched.miss).toBe('worker-lease-gone')
    expect('lease' in fetched && fetched.lease).toEqual(LEASE)
  })
})
