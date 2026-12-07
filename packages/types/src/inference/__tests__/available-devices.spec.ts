/**
 * `availableDevices` over the simulated hosts (D1137, P2): the ONE answer, read
 * straight from each host's inventory, and the three legacy views proved to be
 * projections of it. No host is read from the machine running the spec.
 *
 * A device is written `runtime:<ui value>><dispatch key>`; `-` = not offered to
 * that surface. A `-` on one side only is a deliberate choice (D1137): an alias
 * (`openvino:auto`) or a unit choice inside the one CoreML pool.
 */
import { describe, expect, it } from 'vitest'
import { availableDevices } from '../available-devices.js'
import type { AvailableDevice, InstalledComponents } from '../available-devices.js'
import type { RuntimeId } from '../runtime-capabilities.js'
import {
  enumerateInferenceDevices,
  runtimeDevices,
  supportedRuntimes,
} from '../runtime-capabilities.js'
import { HOSTS, hardwareOfHost, type HostFixture } from './host-fixtures.js'

function installedOf(host: HostFixture): InstalledComponents {
  return {
    onnxExecutionProviders: host.onnxExecutionProviders ?? [],
    webgpuAdapter: host.webgpuAdapter,
  }
}

function written(d: AvailableDevice): string {
  const key =
    d.dispatch === null
      ? '-'
      : d.dispatch.backend === 'cpu'
        ? 'cpu'
        : `${d.dispatch.backend}:${d.dispatch.device}`
  return `${d.runtime}:${d.ui?.value ?? '-'}>${key}`
}

const CPU_ONLY_X64 = ['onnx:cpu>cpu', 'openvino:auto>-', 'openvino:cpu>openvino:cpu']
const APPLE_COREML = ['coreml:all>coreml:all', 'coreml:ane>-', 'coreml:gpu>-', 'coreml:cpu>-']

interface ExpectedAnswer {
  readonly runtimes: readonly RuntimeId[]
  readonly devices: readonly string[]
}

const INTEL_IGPU: ExpectedAnswer = {
  runtimes: ['onnx', 'openvino'],
  devices: ['onnx:cpu>cpu', 'openvino:auto>-', 'openvino:gpu>openvino:gpu'],
}
const CPU_ONLY: ExpectedAnswer = {
  runtimes: ['onnx', 'openvino'],
  devices: CPU_ONLY_X64,
}
const FLOOR: ExpectedAnswer = { runtimes: ['onnx'], devices: ['onnx:cpu>cpu'] }
const CUDA_NODE: ExpectedAnswer = {
  runtimes: ['onnx'],
  devices: ['onnx:cpu>cpu', 'onnx:cuda>cuda:gpu'],
}

const EXPECTED: Readonly<Record<string, ExpectedAnswer>> = {
  'intel-igpu-dri': INTEL_IGPU,
  'intel-no-dri': CPU_ONLY,
  // D1137: no code tells a Gen8 iGPU from a newer one by its device node; the
  // OpenVINO GPU plugin does, when the pool opens it, so the unit is offered.
  'intel-gen8-legacy': INTEL_IGPU,
  'intel-igpu-npu': {
    runtimes: ['onnx', 'openvino'],
    devices: [
      'onnx:cpu>cpu',
      'openvino:auto>-',
      'openvino:gpu>openvino:gpu',
      'openvino:npu>openvino:npu',
    ],
  },
  'intel-npu-without-igpu': {
    runtimes: ['onnx', 'openvino'],
    devices: ['onnx:cpu>cpu', 'openvino:auto>-', 'openvino:npu>openvino:npu'],
  },
  'amd-apu-no-gpu-passed': CPU_ONLY,
  'amd-render-node': {
    runtimes: ['onnx', 'openvino'],
    devices: ['onnx:cpu>cpu', 'openvino:auto>-', 'openvino:cpu>openvino:cpu'],
  },
  'amd-render-node-webgpu-adapter': {
    runtimes: ['onnx', 'openvino'],
    devices: [
      'onnx:cpu>cpu',
      'onnx:webgpu>onnx:webgpu',
      'openvino:auto>-',
      'openvino:cpu>openvino:cpu',
    ],
  },
  'intel-igpu-webgpu-adapter': {
    runtimes: ['onnx', 'openvino'],
    devices: [
      'onnx:cpu>cpu',
      'onnx:webgpu>onnx:webgpu',
      'openvino:auto>-',
      'openvino:gpu>openvino:gpu',
    ],
  },
  'intel-and-amd-gpu': {
    runtimes: ['onnx', 'openvino'],
    devices: [
      'onnx:cpu>cpu',
      'openvino:auto>-',
      'openvino:cpu>openvino:cpu',
      'openvino:gpu>openvino:gpu',
    ],
  },
  'amd-dgpu-intel-npu': {
    runtimes: ['onnx', 'openvino'],
    devices: [
      'onnx:cpu>cpu',
      'openvino:auto>-',
      'openvino:cpu>openvino:cpu',
      'openvino:npu>openvino:npu',
    ],
  },
  'linux-arm64': FLOOR,
  'macos-apple-silicon': {
    runtimes: ['onnx', 'coreml'],
    devices: ['onnx:cpu>cpu', ...APPLE_COREML],
  },
  'macos-intel': FLOOR,
  'nvidia-openable': CPU_ONLY,
  'nvidia-openable-cuda-ep': CUDA_NODE,
  'coral-present-not-openable': CPU_ONLY,
  'coral-usb-openable': {
    runtimes: ['onnx', 'edgetpu'],
    devices: ['onnx:cpu>cpu', 'edgetpu:usb>edgetpu:usb'],
  },
  'wsl2-nvidia-cuda-ep': CUDA_NODE,
  'wsl2-nvidia': CPU_ONLY,
}

describe('availableDevices — the one answer, per simulated host', () => {
  it('has an expectation for every host and no spare', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(HOSTS.map((h) => h.name).sort())
  })

  describe.each(HOSTS.map((h) => [h.name, h] as const))('%s', (name, host) => {
    const answer = availableDevices(host.inventory, installedOf(host))

    it('answers from the inventory', () => {
      expect(answer.runtimes).toEqual(EXPECTED[name]?.runtimes)
      expect(answer.devices.map(written)).toEqual(EXPECTED[name]?.devices)
    })

    it('the supported-runtimes view is that answer', () => {
      expect(supportedRuntimes(hardwareOfHost(host))).toEqual(answer.runtimes)
    })

    it('the UI device view is that answer, runtime by runtime', () => {
      const hw = hardwareOfHost(host)
      for (const runtime of ['onnx', 'openvino', 'coreml', 'edgetpu'] as const) {
        const ui = answer.devices.filter((d) => d.runtime === runtime && d.ui !== null)
        expect(runtimeDevices(runtime, hw)).toEqual(ui.map((d) => d.ui))
      }
    })

    it('the dispatch view is that answer, best first', () => {
      const keys = answer.devices
        .filter((d) => d.dispatch !== null)
        .toSorted((a, b) => (b.dispatch?.score ?? 0) - (a.dispatch?.score ?? 0))
        .map(written)
        .map((w) => w.slice(w.indexOf('>') + 1))
      expect(enumerateInferenceDevices(hardwareOfHost(host)).map((d) => d.key)).toEqual(keys)
    })
  })

  it('no inventory yet: only the CPU floor', () => {
    const answer = availableDevices(null, {
      onnxExecutionProviders: [],
      webgpuAdapter: false,
    })
    expect(answer.runtimes).toEqual(['onnx'])
    expect(answer.devices.map(written)).toEqual(['onnx:cpu>cpu'])
  })

  it('a unit that is not openable never creates a device', () => {
    const host = HOSTS.find((h) => h.name === 'coral-usb-openable')
    if (host === undefined) throw new Error('fixture missing')
    const refused = {
      ...host.inventory,
      units: host.inventory.units.map((u) => (u.kind === 'tpu' ? { ...u, openable: false } : u)),
    }
    const answer = availableDevices(refused, installedOf(host))
    // No edgetpu runtime, and — the Coral not being an accelerator that runs — the OpenVINO CPU target.
    expect(answer.runtimes).toEqual(['onnx', 'openvino'])
    expect(answer.devices.some((d) => d.runtime === 'edgetpu')).toBe(false)
  })

  it('two Corals are two pools, USB first', () => {
    const host = HOSTS.find((h) => h.name === 'coral-usb-openable')
    const stick = host?.inventory.units.find((u) => u.kind === 'tpu')
    if (host === undefined || stick === undefined) throw new Error('fixture missing')
    const two = {
      ...host.inventory,
      units: [...host.inventory.units, { ...stick, id: 'tpu:usb:1' }],
    }
    expect(
      availableDevices(two, installedOf(host))
        .devices.filter((d) => d.runtime === 'edgetpu')
        .map(written),
    ).toEqual(['edgetpu:usb>edgetpu:usb', 'edgetpu:usb:1>edgetpu:usb:1'])
  })
})
