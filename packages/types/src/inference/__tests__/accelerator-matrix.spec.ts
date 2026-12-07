/**
 * The accelerator matrix (D1137): simulated hosts, no real machine read.
 * Each host is a hand-written compute inventory (`host-fixtures.ts`), or a
 * hand-written legacy `HardwareInfo` for the shapes an inventory can no longer
 * produce; the views are asserted over the HardwareInfo.
 *
 * The rule (D1137): a unit exists only if it opens, the CPU always exists, a
 * runtime is offered only when installed on the node AND it has a unit, and the
 * UI list, the node default and dispatch all read the same `availableDevices`.
 * The diff of this file against its P2 version is the record of what P3 changed.
 */
import { describe, expect, it } from 'vitest'
import { HOSTS, hardwareOfHost } from './host-fixtures.js'
import type { HardwareInfo } from '../../interfaces/platform.js'
import {
  enumerateInferenceDevices,
  runtimeDevices,
  scoreRuntimes,
  supportedRuntimes,
} from '../runtime-capabilities.js'
import type { RuntimeId } from '../runtime-capabilities.js'

interface ExpectedHost {
  readonly supported: readonly RuntimeId[]
  /** `value=label` per runtime, in offer order. */
  readonly ui: Readonly<Record<RuntimeId, readonly string[]>>
  /** `backend/format/score/reason[/marker]`, sorted as scoreRuntimes returns them. Absent: no probe, no score. */
  readonly scores?: readonly string[]
  readonly best?: string
  /** `key@score:format`, in dispatch order. */
  readonly dispatch?: readonly string[]
}

const CPU_SCORE = 'cpu/onnx/50/CPU (Python ONNX Runtime)'
const OV_CPU_X64_SCORE = 'openvino/openvino/45/OpenVINO CPU (x64)/openvino-cpu-x64'
const OV_CPU_AMD_SCORE = 'openvino/openvino/65/OpenVINO CPU (AMD x64)'
const WEBGPU_SCORE = 'onnx/onnx/75/ONNX WebGPU'
const NONE: readonly string[] = []
const UI_APPLE = ['all=All (ANE + GPU + CPU)', 'ane=Apple Neural Engine', 'gpu=GPU', 'cpu=CPU']

function ui(
  onnx: readonly string[],
  openvino: readonly string[],
  coreml: readonly string[] = NONE,
  edgetpu: readonly string[] = NONE,
): ExpectedHost['ui'] {
  return { onnx, openvino, coreml, edgetpu }
}

/** An x86-64 host whose accelerators (if any) run no OpenVINO device: the CPU target only. */
const CPU_ONLY_X64: ExpectedHost = {
  supported: ['onnx', 'openvino'],
  ui: ui(['cpu=CPU'], ['auto=Auto', 'cpu=CPU']),
  scores: [CPU_SCORE, OV_CPU_X64_SCORE],
  best: 'cpu',
  dispatch: ['cpu@50:onnx', 'openvino:cpu@45:openvino'],
}

const CPU_ONLY_FLOOR: ExpectedHost = {
  supported: ['onnx'],
  ui: ui(['cpu=CPU'], NONE),
  scores: [CPU_SCORE],
  best: 'cpu',
  dispatch: ['cpu@50:onnx'],
}

const INTEL_IGPU: ExpectedHost = {
  supported: ['onnx', 'openvino'],
  ui: ui(['cpu=CPU'], ['auto=Auto', 'gpu=GPU']),
  scores: ['openvino/openvino/80/Intel OpenVINO', CPU_SCORE],
  best: 'openvino',
  dispatch: ['openvino:gpu@80:openvino', 'cpu@50:onnx'],
}

const CUDA_NODE: ExpectedHost = {
  supported: ['onnx'],
  ui: ui(['cpu=CPU', 'cuda=CUDA'], NONE),
  scores: ['cuda/onnx/85/NVIDIA CUDA (Python ONNX Runtime)', CPU_SCORE],
  best: 'cuda',
  dispatch: ['cuda:gpu@85:onnx', 'cpu@50:onnx'],
}

const EXPECTED: Readonly<Record<string, ExpectedHost>> = {
  'intel-igpu-dri': INTEL_IGPU,
  // Case 3: the OpenVINO CPU device is dispatched, so the runtime IS supported.
  'intel-no-dri': CPU_ONLY_X64,
  'intel-gen8-legacy': INTEL_IGPU,
  'intel-igpu-npu': {
    supported: ['onnx', 'openvino'],
    ui: ui(['cpu=CPU'], ['auto=Auto', 'gpu=GPU', 'npu=NPU']),
    scores: ['openvino/openvino/90/Intel OpenVINO', CPU_SCORE],
    best: 'openvino',
    dispatch: ['openvino:npu@92:openvino', 'openvino:gpu@90:openvino', 'cpu@50:onnx'],
  },
  // Case 5: an openable NPU is dispatched with or without an iGPU.
  'intel-npu-without-igpu': {
    supported: ['onnx', 'openvino'],
    ui: ui(['cpu=CPU'], ['auto=Auto', 'npu=NPU']),
    scores: ['openvino/openvino/92/Intel OpenVINO', CPU_SCORE],
    best: 'openvino',
    dispatch: ['openvino:npu@92:openvino', 'cpu@50:onnx'],
  },
  'amd-apu-no-gpu-passed': CPU_ONLY_X64,
  // Case 8: no WebGPU adapter proven, no WebGPU device (the vendor alone is not evidence).
  'amd-render-node': {
    supported: ['onnx', 'openvino'],
    ui: ui(['cpu=CPU'], ['auto=Auto', 'cpu=CPU']),
    scores: [OV_CPU_AMD_SCORE, CPU_SCORE],
    best: 'openvino',
    dispatch: ['openvino:cpu@65:openvino', 'cpu@50:onnx'],
  },
  'amd-render-node-webgpu-adapter': {
    supported: ['onnx', 'openvino'],
    ui: ui(['cpu=CPU', 'webgpu=WebGPU'], ['auto=Auto', 'cpu=CPU']),
    scores: [WEBGPU_SCORE, OV_CPU_AMD_SCORE, CPU_SCORE],
    best: 'onnx',
    dispatch: ['onnx:webgpu@75:onnx', 'openvino:cpu@65:openvino', 'cpu@50:onnx'],
  },
  // Case 8: an installed WebGPU EP and an opened adapter, on any GPU vendor.
  'intel-igpu-webgpu-adapter': {
    supported: ['onnx', 'openvino'],
    ui: ui(['cpu=CPU', 'webgpu=WebGPU'], ['auto=Auto', 'gpu=GPU']),
    scores: ['openvino/openvino/80/Intel OpenVINO', WEBGPU_SCORE, CPU_SCORE],
    best: 'openvino',
    dispatch: ['openvino:gpu@80:openvino', 'onnx:webgpu@75:onnx', 'cpu@50:onnx'],
  },
  // Case 9: both GPUs are units.
  'intel-and-amd-gpu': {
    supported: ['onnx', 'openvino'],
    ui: ui(['cpu=CPU'], ['auto=Auto', 'cpu=CPU', 'gpu=GPU']),
    scores: ['openvino/openvino/80/Intel OpenVINO', OV_CPU_AMD_SCORE, CPU_SCORE],
    best: 'openvino',
    dispatch: ['openvino:gpu@80:openvino', 'openvino:cpu@65:openvino', 'cpu@50:onnx'],
  },
  // An openable Intel NPU is dispatched beside an AMD GPU too.
  'amd-dgpu-intel-npu': {
    supported: ['onnx', 'openvino'],
    ui: ui(['cpu=CPU'], ['auto=Auto', 'cpu=CPU', 'npu=NPU']),
    scores: ['openvino/openvino/92/Intel OpenVINO', OV_CPU_AMD_SCORE, CPU_SCORE],
    best: 'openvino',
    dispatch: ['openvino:npu@92:openvino', 'openvino:cpu@65:openvino', 'cpu@50:onnx'],
  },
  // Cases 4 and 6: no OpenVINO / CoreML / Coral list on a host that cannot run them.
  'linux-arm64': CPU_ONLY_FLOOR,
  'macos-apple-silicon': {
    supported: ['onnx', 'coreml'],
    ui: ui(['cpu=CPU'], NONE, UI_APPLE),
    scores: ['coreml/coreml/95/Apple Neural Engine (Python CoreML)', CPU_SCORE],
    best: 'coreml',
    dispatch: ['coreml:all@95:coreml', 'cpu@50:onnx'],
  },
  'macos-intel': CPU_ONLY_FLOOR,
  // Case 2: a card with no CUDA EP leaves the OpenVINO CPU target in place.
  'nvidia-openable': CPU_ONLY_X64,
  'nvidia-openable-cuda-ep': CUDA_NODE,
  // Case 1: a Coral that does not open is no accelerator.
  'coral-present-not-openable': CPU_ONLY_X64,
  'coral-usb-openable': {
    supported: ['onnx', 'edgetpu'],
    ui: ui(['cpu=CPU'], NONE, NONE, ['usb=Coral USB']),
    scores: ['edgetpu/tflite/70/Coral Edge TPU (Python LiteRT)', CPU_SCORE],
    best: 'edgetpu',
    dispatch: ['edgetpu:usb@70:tflite', 'cpu@50:onnx'],
  },
  'wsl2-nvidia-cuda-ep': CUDA_NODE,
  'wsl2-nvidia': CPU_ONLY_X64,
}

/** Shapes a P1 inventory can no longer produce: the legacy slots, written by hand. */
const BASE_HW: HardwareInfo = {
  platform: 'linux',
  arch: 'x64',
  cpuModel: 'Intel(R) Core(TM) i7-1260P',
  cpuCores: 8,
  totalRAM_MB: 16384,
  availableRAM_MB: 8192,
  gpu: null,
  npu: null,
}

const DIRECT: Readonly<Record<string, { hw: HardwareInfo | null; expected: ExpectedHost }>> = {
  // D1137: a runtime the host cannot install lists no device, whatever unit is present.
  'arm64-linux-with-intel-gpu-slot': {
    hw: {
      ...BASE_HW,
      arch: 'arm64',
      gpu: { type: 'intel', name: 'Intel iGPU' },
    },
    expected: CPU_ONLY_FLOOR,
  },
  // A probe that answered "a Coral object, no unit": no accelerator, so the CPU target stands.
  'empty-coral-object': {
    hw: { ...BASE_HW, coral: { type: 'coral-edgetpu', units: [] } },
    expected: CPU_ONLY_X64,
  },
  'legacy-coral-usb-count-2': {
    hw: { ...BASE_HW, coral: { type: 'coral-edgetpu', bus: 'usb', count: 2 } },
    expected: {
      supported: ['onnx', 'edgetpu'],
      ui: ui(['cpu=CPU'], NONE, NONE, ['usb=Coral USB', 'usb:1=Coral USB 2']),
      scores: ['edgetpu/tflite/70/Coral Edge TPU (Python LiteRT)', CPU_SCORE],
      best: 'edgetpu',
      dispatch: ['edgetpu:usb@70:tflite', 'edgetpu:usb:1@70:tflite', 'cpu@50:onnx'],
    },
  },
  'coral-usb-and-pcie': {
    hw: {
      ...BASE_HW,
      coral: {
        type: 'coral-edgetpu',
        units: [
          { bus: 'usb', count: 1 },
          { bus: 'pci', count: 1 },
        ],
      },
    },
    expected: {
      supported: ['onnx', 'edgetpu'],
      ui: ui(['cpu=CPU'], NONE, NONE, ['usb=Coral USB', 'pci=Coral PCIe']),
      scores: ['edgetpu/tflite/70/Coral Edge TPU (Python LiteRT)', CPU_SCORE],
      best: 'edgetpu',
      dispatch: ['edgetpu:usb@70:tflite', 'edgetpu:pci@70:tflite', 'cpu@50:onnx'],
    },
  },
  'unusable-nvidia-and-amd-gpu': {
    hw: {
      ...BASE_HW,
      gpu: { type: 'amd', name: 'AMD Radeon RX 6600' },
      nvidia: {
        type: 'nvidia',
        name: 'NVIDIA GeForce RTX 3060',
        usable: false,
        reason: 'no-cuda-execution-provider',
      },
    },
    expected: {
      supported: ['onnx', 'openvino'],
      ui: ui(['cpu=CPU'], ['auto=Auto', 'cpu=CPU']),
      scores: [OV_CPU_AMD_SCORE, CPU_SCORE],
      best: 'openvino',
      dispatch: ['openvino:cpu@65:openvino', 'cpu@50:onnx'],
    },
  },
  // The probe has not answered: only the CPU floor, in every view that can ask.
  'no-probe-yet': {
    hw: null,
    expected: { supported: ['onnx'], ui: ui(['cpu=CPU'], NONE) },
  },
}

const CASES: ReadonlyArray<readonly [string, HardwareInfo | null, ExpectedHost | undefined]> = [
  ...HOSTS.map((h) => [h.name, hardwareOfHost(h), EXPECTED[h.name]] as const),
  ...Object.entries(DIRECT).map(([name, d]) => [name, d.hw, d.expected] as const),
]

describe('accelerator matrix — the three views over simulated hosts', () => {
  it('has an expectation for every host and no spare', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(HOSTS.map((h) => h.name).sort())
  })

  describe.each(CASES)('%s', (_name, hw, expected) => {
    it('supportedRuntimes (the UI runtime list)', () => {
      expect(supportedRuntimes(hw)).toEqual(expected?.supported)
    })

    it('runtimeDevices (the UI device list), per runtime', () => {
      const ids: readonly RuntimeId[] = ['onnx', 'openvino', 'coreml', 'edgetpu']
      const got = Object.fromEntries(
        ids.map((id) => [id, runtimeDevices(id, hw).map((d) => `${d.value}=${d.label}`)]),
      )
      expect(got).toEqual(expected?.ui)
    })

    it('scoreRuntimes (the node default)', () => {
      if (hw === null) return
      const { scores, best } = scoreRuntimes(hw)
      const got = scores.map(
        (s) =>
          `${s.backend}/${s.format}/${s.score}/${s.reason}${s.deviceMarker === undefined ? '' : `/${s.deviceMarker}`}`,
      )
      expect(got).toEqual(expected?.scores)
      expect(best.backend).toBe(expected?.best)
    })

    it('enumerateInferenceDevices (dispatch)', () => {
      if (hw === null) return
      expect(enumerateInferenceDevices(hw).map((d) => `${d.key}@${d.score}:${d.format}`)).toEqual(
        expected?.dispatch,
      )
    })

    it('every dispatched device is in the UI list, and no list offers a runtime the host lacks', () => {
      const listed = new Set<string>()
      for (const id of ['onnx', 'openvino', 'coreml', 'edgetpu'] as const) {
        const devices = runtimeDevices(id, hw)
        if (devices.length > 0) expect(supportedRuntimes(hw)).toContain(id)
        for (const d of devices) listed.add(`${id}:${d.value}`)
      }
      if (hw === null) return
      for (const d of enumerateInferenceDevices(hw)) {
        const runtime = d.backend === 'cpu' || d.backend === 'cuda' ? 'onnx' : d.backend
        const value = d.backend === 'cpu' || d.backend === 'cuda' ? d.backend : d.device
        expect(listed.has(`${runtime}:${value}`)).toBe(true)
      }
    })
  })
})
