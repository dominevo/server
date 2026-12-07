import { describe, expect, it } from 'vitest'
import { enumerateInferenceDevices, scoreRuntimes } from '../runtime-capabilities.js'
import type { HardwareInfo } from '../../interfaces/platform.js'

const base = {
  cpuModel: 'x',
  cpuCores: 4,
  totalRAM_MB: 8000,
  availableRAM_MB: 4000,
}
const x64NoGpu: HardwareInfo = {
  ...base,
  platform: 'linux',
  arch: 'x64',
  gpu: null,
  npu: null,
}

/**
 * An OpenVINO-only model (a CLIP encoder ships openvino + coreml, no onnx) must
 * still have a device to run on when the node has no GPU/NPU passed: OpenVINO's
 * CPU plugin runs on any x86-64 host. It is a SECONDARY device — below the onnx
 * CPU floor — so it never becomes the node default, only a target for a step
 * whose model has no onnx build.
 */
describe('openvino:cpu on an x64 host with no accelerator', () => {
  it('is enumerated beside the cpu floor', () => {
    expect(enumerateInferenceDevices(x64NoGpu).map((d) => d.key)).toEqual(['cpu', 'openvino:cpu'])
  })

  it('never outscores the onnx cpu floor, so the node default stays cpu', () => {
    const { best } = scoreRuntimes(x64NoGpu)
    expect(best.backend).toBe('cpu')
  })

  it('is not offered on Apple Silicon, nor on arm64', () => {
    const arm: HardwareInfo = { ...x64NoGpu, arch: 'arm64' }
    expect(enumerateInferenceDevices(arm).map((d) => d.key)).toEqual(['cpu'])
  })

  it('an Intel iGPU node keeps its single openvino device (no extra openvino:cpu)', () => {
    const intel: HardwareInfo = {
      ...x64NoGpu,
      gpu: { type: 'intel', name: 'iGPU' },
    }
    expect(enumerateInferenceDevices(intel).map((d) => d.key)).toEqual(['openvino:gpu', 'cpu'])
  })

  it('an NVIDIA x64 node with no CUDA EP still gets the OpenVINO CPU target (the card runs nothing)', () => {
    const nvidia: HardwareInfo = {
      ...x64NoGpu,
      nvidia: {
        type: 'nvidia',
        name: 'RTX',
        usable: false,
        reason: 'no-cuda-execution-provider',
      },
    }
    expect(enumerateInferenceDevices(nvidia).map((d) => d.key)).toEqual(['cpu', 'openvino:cpu'])
  })

  it('an NVIDIA x64 node whose CUDA EP is installed does not get a second CPU pool', () => {
    const nvidia: HardwareInfo = {
      ...x64NoGpu,
      nvidia: { type: 'nvidia', name: 'RTX', usable: true },
    }
    expect(enumerateInferenceDevices(nvidia).map((d) => d.key)).toEqual(['cuda:gpu', 'cpu'])
  })

  it('a Coral x64 node does not get a second CPU pool', () => {
    const coral: HardwareInfo = {
      ...x64NoGpu,
      coral: { type: 'coral-edgetpu', bus: 'usb', count: 1 },
    }
    expect(enumerateInferenceDevices(coral).map((d) => d.key)).not.toContain('openvino:cpu')
  })

  it('an NPU-only x64 node does not get one either', () => {
    const npu: HardwareInfo = { ...x64NoGpu, npu: { type: 'intel-npu' } }
    expect(enumerateInferenceDevices(npu).map((d) => d.key)).not.toContain('openvino:cpu')
  })
})
