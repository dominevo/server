/**
 * planning#1435 — an on-motion session of a camera pinned to a node the usability
 * filter dropped (no usable inference device) is never re-homed. It waits under
 * the named reason `no-eligible-device:<node>` (the camera status shows it) and
 * the warning is said once per change, not on every motion edge.
 */
import { CAMERA_TRIGGER } from '@dominevo/types'
import type {
  CameraDetectionConfig,
  IScopedLogger,
  RunnerCameraConfig,
  RunnerLocalLoad,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { RoundRobinInferenceDeviceRotation } from '../device-balancer.js'
import {
  SessionDispatchController,
  type SessionDispatchControllerDeps,
} from '../session-dispatch-controller.js'
import { CORAL, NODE, makeRealStore, seedCoralGpuNode } from './attach-pipeline-fixtures.js'
import { makeSilentLogger } from './e2e-helpers.js'

const DEVICE_ID = 43
const ANE = 'coreml:ane'
const PINNED = 'agent-b'

function fakeLoad(): RunnerLocalLoad {
  return {
    nodeId: NODE,
    attachedCameras: 0,
    activeCameras: 0,
    avgInferenceFps: 0,
    avgInferenceTimeMs: 0,
    queueDepthTotal: 0,
    devices: [],
    hardware: { hasGpu: false },
  }
}

function onMotionConfig(): CameraDetectionConfig {
  return {
    enabled: true,
    pipelineEnabled: true,
    motionSources: ['analyzer'],
    motionStreamId: 'sub',
    detectionStreamId: 'sub',
    motionFps: 2,
    detectionFps: 6,
    motionCooldownMs: 30_000,
    detectionMode: 'on-motion',
    audioMode: 'disabled',
    onboardMotionDrivesAnalyzer: true,
    occupancyRecheckEnabled: false,
    occupancyRecheckSec: 0,
    occupancyRecheckFrames: 0,
    preRollInferenceEnabled: false,
    preRollInferenceFrames: 0,
  }
}

interface Harness {
  readonly controller: SessionDispatchController
  readonly attached: RunnerCameraConfig[]
  readonly recorded: number[]
  readonly errors: string[]
  readonly infos: string[]
  readonly warns: string[]
  /** Move the camera's soft device pin the balancer honours. */
  readonly setPin: (deviceKey: string) => void
}

async function makeHarness(): Promise<Harness> {
  const { store } = makeRealStore()
  await seedCoralGpuNode(store)
  const attached: RunnerCameraConfig[] = []
  const recorded: number[] = []
  const errors: string[] = []
  const infos: string[] = []
  const warns: string[] = []
  const logger: IScopedLogger = {
    ...makeSilentLogger(),
    error: (message: string) => void errors.push(message),
    info: (message: string) => void infos.push(message),
    warn: (message: string) => void warns.push(message),
  }
  // `withTags` must hand back the SAME capturing logger.
  const capturing: IScopedLogger = { ...logger, withTags: () => capturing }
  let pin = ANE
  const deps: SessionDispatchControllerDeps = {
    ledger: {
      hasAssignment: () => false,
      hasPending: () => false,
      markDispatching: () => ({ dispose: () => {} }),
    } as unknown as SessionDispatchControllerDeps['ledger'],
    topology: {
      detectionEligibleNodes: () => [NODE, PINNED],
    } as unknown as SessionDispatchControllerDeps['topology'],
    loadService: {
      collectAgentLoad: async () => [fakeLoad()],
    } as unknown as SessionDispatchControllerDeps['loadService'],
    settingsStore: store,
    getEligibleInferenceDevices: async () => ({ [CORAL]: 1, [ANE]: 1 }),
    isNodeInferenceUsable: (nodeId) => nodeId !== PINNED,
    unusableInferenceNodeIds: () => [],
    getInferenceDeviceCaps: async () => ({}),
    readPipelineDevicePin: async () => pin,
    inferenceRotation: new RoundRobinInferenceDeviceRotation(),
    attachOn: async (_nodeId: string, config: RunnerCameraConfig) => {
      attached.push(config)
    },
    detachOn: async () => {},
    recordAssignment: (deviceId) => {
      recorded.push(deviceId)
    },
    dropAssignment: () => {},
    reconcilePlacementFromRunners: async () => {},
    getActiveDetectionConfig: () => onMotionConfig(),
    dropActiveDetection: () => {},
    listZones: async () => [],
    readPipelinePin: async () => PINNED,
    logger: capturing,
  }
  return {
    controller: new SessionDispatchController(deps),
    attached,
    recorded,
    errors,
    infos,
    warns,
    setPin: (deviceKey) => {
      pin = deviceKey
    },
  }
}

describe('an on-motion session pinned to a node with no usable inference device', () => {
  it('is refused under the named reason, never re-homed, and warns once', async () => {
    const h = await makeHarness()

    await h.controller.handleSessionMotion(DEVICE_ID, true, undefined, 'analyzer', CAMERA_TRIGGER)
    await h.controller.handleSessionMotion(DEVICE_ID, true, undefined, 'analyzer', CAMERA_TRIGGER)

    expect(h.attached).toEqual([])
    expect(h.recorded).toEqual([])
    expect(h.controller.refusalReason(DEVICE_ID)).toBe(`no-eligible-device:${PINNED}`)
    expect(h.warns.filter((w) => w.startsWith('pinned node has no usable'))).toHaveLength(1)
  })
})
