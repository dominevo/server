import { describe, expect, it } from 'vitest'
import type { InferenceDeviceDescriptor } from '@dominevo/types'
import {
  isDefaultPoolExcluded,
  mergeInferenceDevices,
  resolveInferenceDeviceEligibility,
} from '../inference-device-model.js'

/**
 * planning#1031: a fresh CPU-only node (AMD Ryzen, no GPU passed) reported `cpu`
 * and `openvino:cpu` as available but disabled; the selected engine
 * (`openvino:cpu`) was then "excluded", so no camera was ever attached.
 */
function mk(
  key: string,
  backend: string,
  device: string,
  format: string,
  available = true,
): InferenceDeviceDescriptor {
  return {
    key,
    backend,
    device,
    format,
    available,
  } as InferenceDeviceDescriptor
}

const CPU = mk('cpu', 'cpu', 'cpu', 'onnx')
const OV_CPU = mk('openvino:cpu', 'openvino', 'cpu', 'openvino')
const IGPU = mk('openvino:gpu', 'openvino', 'gpu', 'openvino')
const NPU = mk('openvino:npu', 'openvino', 'npu', 'openvino')
const CORAL = mk('edgetpu:usb', 'edgetpu', 'usb', 'edgetpu')

const enabledKeys = (views: ReturnType<typeof mergeInferenceDevices>): string[] =>
  views.filter((v) => v.enabled).map((v) => v.key)

describe('the CPU default on a node with no accelerator', () => {
  it('enables exactly one device: openvino:cpu when the runtime reports it', () => {
    expect(enabledKeys(mergeInferenceDevices([CPU, OV_CPU], {}))).toEqual(['openvino:cpu'])
  })

  it('enables the bare cpu floor when nothing better is reported', () => {
    expect(enabledKeys(mergeInferenceDevices([CPU], {}))).toEqual(['cpu'])
  })

  it('makes the selected engine eligible, so detection is not refused', () => {
    const eligibility = resolveInferenceDeviceEligibility([CPU, OV_CPU], {})
    expect(Object.keys(eligibility.eligible)).toEqual(['openvino:cpu'])
    expect(isDefaultPoolExcluded(eligibility, 'openvino:cpu')).toBe(false)
  })

  it('an explicit stored disable wins', () => {
    const stored = { 'openvino:cpu': { enabled: false, weight: 1 } }
    expect(enabledKeys(mergeInferenceDevices([CPU, OV_CPU], stored))).toEqual([])
  })

  it('an explicit stored enable of the other CPU device wins too', () => {
    const stored = { cpu: { enabled: true, weight: 1 } }
    expect(enabledKeys(mergeInferenceDevices([CPU, OV_CPU], stored)).toSorted()).toEqual([
      'cpu',
      'openvino:cpu',
    ])
  })

  it('an unavailable CPU-class device is not defaulted on', () => {
    expect(
      enabledKeys(mergeInferenceDevices([mk('cpu', 'cpu', 'cpu', 'onnx', false)], {})),
    ).toEqual([])
  })
})

describe('a node with an accelerator is unchanged', () => {
  it.each([
    ['iGPU', [CPU, OV_CPU, IGPU], ['openvino:gpu']],
    ['NPU', [CPU, OV_CPU, NPU], ['openvino:npu']],
    ['Coral', [CPU, CORAL], ['edgetpu:usb']],
  ])('%s: the CPU stays opt-in', (_name, probed, expected) => {
    expect(enabledKeys(mergeInferenceDevices(probed, {}))).toEqual(expected)
  })

  it('an accelerator the operator disabled does not turn the CPU on', () => {
    const stored = { 'openvino:gpu': { enabled: false, weight: 1 } }
    expect(enabledKeys(mergeInferenceDevices([CPU, OV_CPU, IGPU], stored))).toEqual([])
  })

  it('an accelerator that is listed but unavailable does not block the CPU default', () => {
    const gone = mk('openvino:gpu', 'openvino', 'gpu', 'openvino', false)
    expect(enabledKeys(mergeInferenceDevices([CPU, OV_CPU, gone], {}))).toEqual([
      'openvino:cpu',
      'openvino:gpu',
    ])
  })
})

describe('the CPU is a fallback even when it is openvino:cpu (D215, planning#1031)', () => {
  // What Activate stores after the fix: only the patched entry, never the derived default.
  const STORED_BY_ACTIVATE = { 'openvino:cpu': { enabled: true, weight: 1 } }

  it('reports whether an entry is stored or only derived', () => {
    const views = mergeInferenceDevices([CPU, OV_CPU], STORED_BY_ACTIVATE)
    expect(views.map((v) => [v.key, v.stored])).toEqual([
      ['cpu', false],
      ['openvino:cpu', true],
    ])
  })

  it('an iGPU added later takes the node: openvino:cpu is accelerator-preferred, not dispatched', () => {
    const { eligible, excluded } = resolveInferenceDeviceEligibility(
      [CPU, OV_CPU, IGPU],
      STORED_BY_ACTIVATE,
    )
    expect(Object.keys(eligible)).toEqual(['openvino:gpu'])
    expect(excluded).toContainEqual({
      key: 'openvino:cpu',
      reason: 'accelerator-preferred',
      format: 'openvino',
    })
  })

  it('a GPU probe blip: the stored CPU takes the node only while the GPU is gone, then steps back', () => {
    const gone = mk('openvino:gpu', 'openvino', 'gpu', 'openvino', false)
    const during = resolveInferenceDeviceEligibility([CPU, OV_CPU, gone], STORED_BY_ACTIVATE)
    expect(Object.keys(during.eligible)).toEqual(['openvino:cpu'])
    const after = resolveInferenceDeviceEligibility([CPU, OV_CPU, IGPU], STORED_BY_ACTIVATE)
    expect(Object.keys(after.eligible)).toEqual(['openvino:gpu'])
  })

  it('the derived default does not stick across the blip: with nothing stored it goes off when the GPU is back', () => {
    const gone = mk('openvino:gpu', 'openvino', 'gpu', 'openvino', false)
    expect(enabledKeys(mergeInferenceDevices([CPU, OV_CPU, gone], {}))).toEqual([
      'openvino:cpu',
      'openvino:gpu',
    ])
    expect(enabledKeys(mergeInferenceDevices([CPU, OV_CPU, IGPU], {}))).toEqual(['openvino:gpu'])
  })
})
