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

  it('prefers a model that crashes on none of the group devices over a more accurate one that crashes on one', () => {
    const rec = recommendNode({ node: hub({ 'openvino:npu': [picked ?? ''] }) })
    expect(rec.acceleratorModelId).not.toBe(picked)
    expect(rec.devices.flatMap((d) => d.reasons.map((r) => r.kind))).not.toContain(
      'crashed-model-kept',
    )
  })

  it('keeps the pick, and says on which device it crashed, when every candidate crashed somewhere', () => {
    // GPU refuses every id but the t-models, the NPU refuses the t-models: no
    // model is crash-free on both. The group still gets a model (never an
    // empty group), and the plan names the device the pick crashed on.
    const ids = Object.keys(FORMATS)
    const rec = recommendNode({
      node: hub({
        'openvino:gpu': ids.filter((id) => !id.startsWith('yolov9t')),
        'openvino:npu': ids.filter((id) => id.startsWith('yolov9t')),
      }),
    })
    expect(rec.acceleratorModelId).toBe(picked)
    const gpu = rec.devices.find((d) => d.deviceKey === 'openvino:gpu')
    expect(gpu?.chosen?.modelId).toBe(picked)
    expect(gpu?.reasons).toContainEqual({ kind: 'crashed-model-kept', modelId: picked })
    const npu = rec.devices.find((d) => d.deviceKey === 'openvino:npu')
    expect(npu?.reasons.map((r) => r.kind)).not.toContain('crashed-model-kept')
  })

  it('gives its own reason, not no-family-build, when every candidate crashed on a device', () => {
    const all = Object.keys(FORMATS)
    const rec = recommendNode({ node: hub({ 'openvino:gpu': all }) })
    expect(rec.acceleratorModelId).toBe(picked)
    const gpu = rec.devices.find((d) => d.deviceKey === 'openvino:gpu')
    expect(gpu?.chosen).not.toBeNull()
    expect(gpu?.reasons).toContainEqual({ kind: 'all-candidates-crashed' })
    expect(gpu?.reasons.map((r) => r.kind)).not.toContain('no-family-build')
  })

  it('a model crashed on the GPU stays available to a CPU, which is its own group', () => {
    const cpuPick = baseline.devices.find((d) => d.deviceKey === 'cpu')?.chosen?.modelId ?? ''
    const rec = recommendNode({ node: hub({ 'openvino:gpu': [cpuPick] }) })
    expect(rec.devices.find((d) => d.deviceKey === 'cpu')?.chosen?.modelId).toBe(cpuPick)
  })

  it('judges a CPU on its own crashes', () => {
    const cpuPick = baseline.devices.find((d) => d.deviceKey === 'cpu')?.chosen?.modelId ?? ''
    const rec = recommendNode({ node: hub({ cpu: [cpuPick] }) })
    expect(rec.devices.find((d) => d.deviceKey === 'cpu')?.chosen?.modelId).not.toBe(cpuPick)
  })
})
