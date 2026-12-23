/**
 * The dispatch reconcile does not re-register an armed camera on every pass,
 * only when its re-check is due.
 *
 * `known` is the placement ledger, and an on-motion camera has no ledger
 * entry while it idles (its detection is ARMED, not attached). Every such
 * camera was therefore in the gap on EVERY pass, and every slot-change of any
 * camera schedules a pass: 30 armed cameras and a flapping channel list made
 * 26 900 `handleDeviceRegistered` an hour, each one an RPC to the broker and a
 * chance to restart detection. A lost slot event (events are telemetry, D8)
 * must still be repaired, so each armed camera is re-checked once per
 * `ARMED_RECHECK_INTERVAL_MS`, spread per camera.
 */
import type { IScopedLogger, ProfileSlot } from '@dominevo/types'
import type { NodeTopologyService } from '../node-topology.js'
import type { PlacementLedger } from '../placement-ledger.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ARMED_RECHECK_INTERVAL_MS, ARMED_RECHECK_SPREAD_MS } from '../orchestrator-types.js'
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
  const ledger: Pick<PlacementLedger, 'listConfigIds' | 'snapshotForReconcile'> = {
    listConfigIds: () => opts.ledgerConfigs ?? [],
    snapshotForReconcile: () => ({ assignedNodeById: new Map(), dispatching: new Set() }),
  }
  const topology: Pick<NodeTopologyService, 'collectRunnerNodeIds'> = {
    collectRunnerNodeIds: () => [],
  }
  const fakes = {
    api: () => api,
    ledger,
    topology,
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
  }
  // Only the members the dispatch pass reads exist; `Object.create(null)` is the
  // untyped seam that lets the fakes stand in for the full deps without
  // a cast. `Pick`/`Partial` above keep every fake checked against its real type.
  const deps: ReconcileControllerDeps = Object.assign(Object.create(null), fakes)
  return { controller: new ReconcileController(deps), registered }
}

async function pass(controller: ReconcileController): Promise<void> {
  controller.scheduleReconcile()
  await vi.advanceTimersByTimeAsync(5_000)
}

describe('dispatch reconcile gap', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000_000)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a burst of slot changes causes no registration while every desired camera is armed', async () => {
    const { controller, registered } = makeHarness({ desired: [10, 11, 12], armed: [10, 11, 12] })
    for (let i = 0; i < 20; i += 1) await pass(controller)
    expect(registered).toEqual([])
  })

  it('re-checks an armed camera once its interval is due, so a lost slot event is repaired', async () => {
    const { controller, registered } = makeHarness({ desired: [10, 11, 12], armed: [10, 11, 12] })
    await pass(controller)
    expect(registered).toEqual([])

    await vi.advanceTimersByTimeAsync(ARMED_RECHECK_INTERVAL_MS + ARMED_RECHECK_SPREAD_MS)
    await pass(controller)
    expect([...registered].sort()).toEqual([10, 11, 12])

    // Not again until the next interval, however many passes run.
    for (let i = 0; i < 20; i += 1) await pass(controller)
    expect(registered).toHaveLength(3)

    await vi.advanceTimersByTimeAsync(ARMED_RECHECK_INTERVAL_MS + ARMED_RECHECK_SPREAD_MS)
    await pass(controller)
    expect(registered).toHaveLength(6)
  })

  it('spreads the re-checks: not every armed camera falls due in the same pass', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => 100 + i)
    const { controller, registered } = makeHarness({ desired: ids, armed: ids })
    await pass(controller)
    await vi.advanceTimersByTimeAsync(ARMED_RECHECK_INTERVAL_MS + ARMED_RECHECK_SPREAD_MS / 2)
    await pass(controller)
    expect(registered.length).toBeGreaterThan(0)
    expect(registered.length).toBeLessThan(ids.length)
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
