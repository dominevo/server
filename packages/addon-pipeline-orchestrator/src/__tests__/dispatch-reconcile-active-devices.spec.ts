/**
 * The dispatch reconcile does not re-register a camera whose detection is
 * already armed here.
 *
 * `known` is the placement ledger, and an on-motion camera has no ledger
 * entry while it idles (its detection is ARMED, not attached). Every such
 * camera was therefore in the gap on EVERY pass, and every slot-change of any
 * camera schedules a pass: 30 armed cameras and a flapping channel list made
 * 26 900 `handleDeviceRegistered` an hour, each one an RPC to the broker and a
 * chance to restart detection.
 */
import type { IScopedLogger, ProfileSlot } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReconcileController, type ReconcileControllerDeps } from '../reconcile-controller.js'

const quietLogger: IScopedLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
  child: () => quietLogger,
  withTags: () => quietLogger,
}

function slotFor(deviceId: number): ProfileSlot {
  return {
    deviceId,
    profile: 'high',
    brokerId: `${deviceId}/high`,
    status: 'streaming',
    sourceCamStreamId: 'native:main',
  }
}

function makeHarness(opts: {
  readonly desired: readonly number[]
  readonly armed: readonly number[]
  readonly ledgerConfigs?: readonly number[]
}) {
  const registered: number[] = []
  const api = {
    streamBroker: { listAllProfileSlots: { query: async () => opts.desired.map(slotFor) } },
    deviceManager: { listAll: { query: async () => opts.desired.map((id) => ({ id })) } },
    pipelineRunner: { getLocalCameras: { query: async () => [] } },
  }
  const deps = {
    api: () => api,
    ledger: {
      listConfigIds: () => opts.ledgerConfigs ?? [],
      snapshotForReconcile: () => ({ assignedNodeById: new Map(), dispatching: new Set() }),
    },
    topology: { collectRunnerNodeIds: () => [] },
    logger: quietLogger,
    handleDeviceRegistered: async (deviceId: number) => {
      registered.push(deviceId)
    },
    handleDeviceUnregistered: async () => undefined,
    activeDeviceIds: () => new Set(opts.armed),
    isSessionCamera: () => true,
    isIdleSessionCamera: () => true,
    isMotionWatchAttachment: () => false,
    deregisterSession: () => undefined,
  } as unknown as ReconcileControllerDeps
  return { controller: new ReconcileController(deps), registered }
}

async function pass(controller: ReconcileController): Promise<void> {
  controller.scheduleReconcile()
  await vi.advanceTimersByTimeAsync(5_000)
}

describe('dispatch reconcile gap', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('registers nothing, however many passes run, when every desired camera is armed', async () => {
    const { controller, registered } = makeHarness({ desired: [10, 11, 12], armed: [10, 11, 12] })
    for (let i = 0; i < 20; i += 1) await pass(controller)
    expect(registered).toEqual([])
  })

  it('still registers a desired camera nothing here has armed (first start / camera back)', async () => {
    const { controller, registered } = makeHarness({ desired: [10, 11, 12], armed: [10, 12] })
    await pass(controller)
    expect(registered).toEqual([11])
  })

  it('still skips a camera the placement ledger already knows', async () => {
    const { controller, registered } = makeHarness({
      desired: [10, 11],
      armed: [],
      ledgerConfigs: [10],
    })
    await pass(controller)
    expect(registered).toEqual([11])
  })
})
