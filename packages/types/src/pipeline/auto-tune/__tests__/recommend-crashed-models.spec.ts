/**
 * Auto tune does not recommend a model a node recorded as crashed while
 * loading on a device (#1484). The accelerators of a node share ONE model, so
 * a crash on any of them removes the model from the group's candidates; a CPU
 * is its own group and is judged on its own.
 */
import { describe, expect, it } from 'vitest'
import type { HardwareInfo } from '../../../interfaces/platform.js'
import type { ModelFormat } from '../../../types/models.js'
import { type AutoTuneNodeInput, recommendNode } from '../recommend.js'

const HW: HardwareInfo = {
  platform: 'linux',
  arch: 'x64',
  cpuModel: 'Intel(R) Core(TM) Ultra 7 265K',
  cpuCores: 20,
  totalRAM_MB: 65536,
  availableRAM_MB: 32768,
  gpu: null,
  npu: null,
}

const FORMATS: Readonly<Record<string, readonly ModelFormat[]>> = Object.fromEntries(
  ['t', 's', 'm'].flatMap((tier) =>
    ['320', '640'].flatMap((res) => [
      [`yolov9${tier}-${res}`, ['onnx', 'openvino'] as const],
      [`yolov9${tier}-${res}-int8`, ['openvino'] as const],
    ]),
  ),
)

function hub(crashed: Readonly<Record<string, readonly string[]>>): AutoTuneNodeInput {
  return {
    nodeId: 'hub',
    reachable: true,
    hardware: HW,
    devices: ['cpu', 'openvino:gpu', 'openvino:npu'].map((key) => ({
      key,
      format: key === 'cpu' ? 'onnx' : 'openvino',
      enabled: true,
      available: true,
      ...(crashed[key] !== undefined ? { crashedModelIds: crashed[key] } : {}),
    })),
    formatsByModel: FORMATS,
  }
}

describe('Auto tune and models recorded as crashed', () => {
  const baseline = recommendNode({ node: hub({}) })
  const picked = baseline.acceleratorModelId

  it('has a baseline pick to take away', () => {
    expect(picked).not.toBeNull()
  })

  it('does not pick the model that crashed on the GPU', () => {
    const rec = recommendNode({ node: hub({ 'openvino:gpu': [picked ?? ''] }) })
    expect(rec.acceleratorModelId).not.toBeNull()
    expect(rec.acceleratorModelId).not.toBe(picked)
    for (const key of ['openvino:gpu', 'openvino:npu']) {
      expect(rec.devices.find((d) => d.deviceKey === key)?.chosen?.modelId).toBe(
        rec.acceleratorModelId,
      )
    }
  })

  it('a crash on one accelerator removes the model from the whole accelerator group', () => {
    const rec = recommendNode({ node: hub({ 'openvino:npu': [picked ?? ''] }) })
    expect(rec.acceleratorModelId).not.toBe(picked)
  })

  it('a crash recorded for a model that is not the pick changes nothing', () => {
    const rec = recommendNode({ node: hub({ 'openvino:gpu': ['yolov9t-320'] }) })
    expect(rec.acceleratorModelId).toBe(picked)
  })

  it('leaves the CPU group alone when only an accelerator crashed', () => {
    const rec = recommendNode({ node: hub({ 'openvino:gpu': [picked ?? ''] }) })
    expect(rec.devices.find((d) => d.deviceKey === 'cpu')?.chosen?.modelId).toBe(
      baseline.devices.find((d) => d.deviceKey === 'cpu')?.chosen?.modelId,
    )
  })

  it('picks nothing for the group (never a crashed model) when every candidate crashed', () => {
    const all = Object.keys(FORMATS)
    const rec = recommendNode({ node: hub({ 'openvino:gpu': all }) })
    expect(rec.acceleratorModelId).toBeNull()
    expect(rec.devices.find((d) => d.deviceKey === 'openvino:gpu')?.chosen).toBeNull()
  })
})
