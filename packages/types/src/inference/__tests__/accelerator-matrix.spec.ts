/**
 * The accelerator matrix (D1137, P2): simulated hosts, no real machine read.
 * Each host is a hand-written compute inventory (`host-fixtures.ts`); the
 * legacy views are asserted over the HardwareInfo derived from it.
 *
 * CHARACTERISATION: the expectations below are what the code produced BEFORE
 * the views became thin readers of `availableDevices`. Where one contradicts
 * the ADR it is marked `// ADR:` — the view keeps today's answer until the ADR
 * (P3) decides otherwise.
 */
import { describe, expect, it } from 'vitest'
import { HOSTS, hardwareOfHost } from './host-fixtures.js'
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
  /** `backend/format/score/reason[/marker]`, sorted as scoreRuntimes returns them. */
  readonly scores: readonly string[]
  readonly best: string
  /** `key@score:format`, in dispatch order. */
  readonly dispatch: readonly string[]
}

const EXPECTED: Readonly<Record<string, ExpectedHost>> = {
  'intel-igpu-dri': {
    supported: ['onnx', 'openvino'],
    ui: {
      onnx: ['cpu=CPU'],
      openvino: ['auto=Auto', 'cpu=CPU', 'gpu=GPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: ['openvino/openvino/80/Intel OpenVINO', 'cpu/onnx/50/CPU (Python ONNX Runtime)'],
    best: 'openvino',
    dispatch: ['openvino:gpu@80:openvino', 'cpu@50:onnx'],
  },
  'intel-no-dri': {
    supported: ['onnx'],
    ui: {
      onnx: ['cpu=CPU'],
      openvino: ['auto=Auto', 'cpu=CPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: [
      'cpu/onnx/50/CPU (Python ONNX Runtime)',
      'openvino/openvino/45/OpenVINO CPU (x64)/openvino-cpu-x64',
    ],
    best: 'cpu',
    dispatch: ['cpu@50:onnx', 'openvino:cpu@45:openvino'],
  },
  'intel-gen8-legacy': {
    supported: ['onnx', 'openvino'],
    ui: {
      onnx: ['cpu=CPU'],
      openvino: ['auto=Auto', 'cpu=CPU', 'gpu=GPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: ['openvino/openvino/80/Intel OpenVINO', 'cpu/onnx/50/CPU (Python ONNX Runtime)'],
    best: 'openvino',
    dispatch: ['openvino:gpu@80:openvino', 'cpu@50:onnx'],
  },
  'intel-igpu-npu': {
    supported: ['onnx', 'openvino'],
    ui: {
      onnx: ['cpu=CPU'],
      openvino: ['auto=Auto', 'cpu=CPU', 'gpu=GPU', 'npu=NPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: ['openvino/openvino/90/Intel OpenVINO', 'cpu/onnx/50/CPU (Python ONNX Runtime)'],
    best: 'openvino',
    dispatch: ['openvino:npu@92:openvino', 'openvino:gpu@90:openvino', 'cpu@50:onnx'],
  },
  'intel-npu-without-igpu': {
    supported: ['onnx'],
    ui: {
      onnx: ['cpu=CPU'],
      openvino: ['auto=Auto', 'cpu=CPU', 'npu=NPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: ['cpu/onnx/50/CPU (Python ONNX Runtime)'],
    best: 'cpu',
    dispatch: ['cpu@50:onnx'],
  },
  'amd-apu-no-gpu-passed': {
    supported: ['onnx'],
    ui: {
      onnx: ['cpu=CPU'],
      openvino: ['auto=Auto', 'cpu=CPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: [
      'cpu/onnx/50/CPU (Python ONNX Runtime)',
      'openvino/openvino/45/OpenVINO CPU (x64)/openvino-cpu-x64',
    ],
    best: 'cpu',
    dispatch: ['cpu@50:onnx', 'openvino:cpu@45:openvino'],
  },
  'amd-render-node': {
    supported: ['onnx', 'openvino'],
    ui: {
      onnx: ['cpu=CPU', 'webgpu=WebGPU (AMD iGPU)'],
      openvino: ['cpu=CPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: [
      'onnx/onnx/75/ONNX WebGPU (AMD iGPU)',
      'openvino/openvino/65/OpenVINO CPU (AMD x64)',
      'cpu/onnx/50/CPU (Python ONNX Runtime)',
    ],
    best: 'onnx',
    dispatch: ['onnx:webgpu@75:onnx', 'openvino:cpu@65:openvino', 'cpu@50:onnx'],
  },
  'linux-arm64': {
    supported: ['onnx'],
    ui: {
      onnx: ['cpu=CPU'],
      openvino: ['auto=Auto', 'cpu=CPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: ['cpu/onnx/50/CPU (Python ONNX Runtime)'],
    best: 'cpu',
    dispatch: ['cpu@50:onnx'],
  },
  'macos-apple-silicon': {
    supported: ['onnx', 'coreml'],
    ui: {
      onnx: ['cpu=CPU', 'coreml=CoreML EP'],
      openvino: ['auto=Auto', 'cpu=CPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'ane=Apple Neural Engine', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: [
      'coreml/coreml/95/Apple Neural Engine (Python CoreML)',
      'cpu/onnx/50/CPU (Python ONNX Runtime)',
    ],
    best: 'coreml',
    dispatch: ['coreml:all@95:coreml', 'cpu@50:onnx'],
  },
  'macos-intel': {
    supported: ['onnx', 'coreml'],
    ui: {
      onnx: ['cpu=CPU'],
      openvino: ['auto=Auto', 'cpu=CPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: ['cpu/onnx/50/CPU (Python ONNX Runtime)'],
    best: 'cpu',
    dispatch: ['cpu@50:onnx'],
  },
  'nvidia-openable': {
    supported: ['onnx'],
    ui: {
      onnx: ['cpu=CPU'],
      openvino: ['auto=Auto', 'cpu=CPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: ['cpu/onnx/50/CPU (Python ONNX Runtime)'],
    best: 'cpu',
    dispatch: ['cpu@50:onnx'],
  },
  'nvidia-openable-cuda-ep': {
    supported: ['onnx'],
    ui: {
      onnx: ['cpu=CPU', 'cuda=CUDA'],
      openvino: ['auto=Auto', 'cpu=CPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: [
      'cuda/onnx/85/NVIDIA CUDA (Python ONNX Runtime)',
      'cpu/onnx/50/CPU (Python ONNX Runtime)',
    ],
    best: 'cuda',
    dispatch: ['cuda:gpu@85:onnx', 'cpu@50:onnx'],
  },
  'coral-present-not-openable': {
    supported: ['onnx'],
    ui: {
      onnx: ['cpu=CPU'],
      openvino: ['auto=Auto', 'cpu=CPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: ['cpu/onnx/50/CPU (Python ONNX Runtime)'],
    best: 'cpu',
    dispatch: ['cpu@50:onnx'],
  },
  'coral-usb-openable': {
    supported: ['onnx', 'edgetpu'],
    ui: {
      onnx: ['cpu=CPU'],
      openvino: ['auto=Auto', 'cpu=CPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: [
      'edgetpu/tflite/70/Coral Edge TPU (Python LiteRT)',
      'cpu/onnx/50/CPU (Python ONNX Runtime)',
    ],
    best: 'edgetpu',
    dispatch: ['edgetpu:usb@70:tflite', 'cpu@50:onnx'],
  },
  'wsl2-nvidia': {
    supported: ['onnx'],
    ui: {
      onnx: ['cpu=CPU'],
      openvino: ['auto=Auto', 'cpu=CPU'],
      coreml: ['all=All (ANE + GPU + CPU)', 'gpu=GPU', 'cpu=CPU'],
      edgetpu: ['usb=Coral USB'],
    },
    scores: ['cpu/onnx/50/CPU (Python ONNX Runtime)'],
    best: 'cpu',
    dispatch: ['cpu@50:onnx'],
  },
}

describe('accelerator matrix — the three views over simulated hosts', () => {
  it('has an expectation for every host and no spare', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(HOSTS.map((h) => h.name).sort())
  })

  describe.each(HOSTS.map((h) => [h.name, h] as const))('%s', (name, host) => {
    const expected = EXPECTED[name]
    const hw = hardwareOfHost(host)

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
      const { scores, best } = scoreRuntimes(hw)
      const got = scores.map(
        (s) =>
          `${s.backend}/${s.format}/${s.score}/${s.reason}${s.deviceMarker === undefined ? '' : `/${s.deviceMarker}`}`,
      )
      expect(got).toEqual(expected?.scores)
      expect(best.backend).toBe(expected?.best)
    })

    it('enumerateInferenceDevices (dispatch)', () => {
      expect(enumerateInferenceDevices(hw).map((d) => `${d.key}@${d.score}:${d.format}`)).toEqual(
        expected?.dispatch,
      )
    })
  })
})
