/**
 * D1137 — an operator pin on a device the rules no longer OFFER.
 *
 * An Intel iGPU node stopped listing `openvino:cpu` (its GPU is the target). An
 * operator who had it enabled keeps it dispatching while the host still opens
 * it; a pin on a device the host cannot open stays ABSENT (the existing refusal).
 */
import type { HardwareInfo } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import PipelineOrchestratorAddon from '../index.js'
import {
  makeFakeBroker,
  makeFakeContext,
  makeFakeRunner,
  wireRunnerToBroker,
} from './e2e-helpers.js'

const NODE = 'agent-a'
const OV_CPU = 'openvino:cpu'
const OV_GPU = 'openvino:gpu'

function hardware(arch: 'x64' | 'arm64'): HardwareInfo {
  return {
    platform: 'linux',
    arch,
    cpuModel: 'cpu',
    cpuCores: 4,
    totalRAM_MB: 8192,
    availableRAM_MB: 4096,
    gpu: arch === 'x64' ? { type: 'intel', name: 'Intel UHD' } : null,
    npu: null,
  }
}

function device(key: string) {
  const [backend, dev] = key.split(':')
  return {
    key,
    backend,
    device: dev,
    format: 'openvino',
    runtime: 'python',
    score: 10,
    available: true,
  }
}

async function boot(arch: 'x64' | 'arm64'): Promise<PipelineOrchestratorAddon> {
  const broker = makeFakeBroker('hub')
  const runner = makeFakeRunner({ nodeId: NODE })
  wireRunnerToBroker(broker, NODE, runner)
  broker.addNode(NODE)
  const { ctx } = makeFakeContext({
    addonConfig: { moleculerBroker: broker },
    initialGlobalSettings: { enabledNodes: [NODE] },
    providers: {
      'pipeline-executor': {
        getSchema: async () => ({
          availableEngines: [],
          selectedEngine: { runtime: 'python', backend: 'openvino', format: 'openvino' },
          slots: [],
        }),
      },
      'platform-probe': {
        getCapabilities: () => ({
          nodeId: NODE,
          reachable: true,
          // The probe lists what the rules OFFER: the iGPU target, no CPU target.
          devices: arch === 'x64' ? [device(OV_GPU)] : [],
          hardware: hardware(arch),
        }),
      },
    },
  })
  const addon = new PipelineOrchestratorAddon()
  await addon.initialize(ctx)
  await addon.setAgentInferenceDevices({
    agentNodeId: NODE,
    inferenceDevices: { [OV_CPU]: { enabled: true } },
  })
  return addon
}

describe('a stored pin on a device the rules no longer offer (D1137)', () => {
  let addon: PipelineOrchestratorAddon | null = null
  afterEach(async () => {
    if (addon) await addon.shutdown()
    addon = null
  })

  it('stays present and enabled while the host still opens it', async () => {
    addon = await boot('x64')
    const view = await addon.getNodeInferenceDevices({ nodeId: NODE })
    expect(view.devices.find((d) => d.key === OV_CPU)).toMatchObject({
      presence: 'present',
      available: true,
      enabled: true,
    })
  })

  it('stays ABSENT on a host that cannot open it', async () => {
    addon = await boot('arm64')
    const view = await addon.getNodeInferenceDevices({ nodeId: NODE })
    expect(view.devices.find((d) => d.key === OV_CPU)).toMatchObject({
      presence: 'absent',
      available: false,
    })
  })
})
