/**
 * `availableDevices` over the simulated hosts (D1137, P2): the ONE answer, read
 * straight from each host's inventory, and the three legacy views proved to be
 * projections of it. No host is read from the machine running the spec.
 *
 * A device is written `runtime:<ui value>><dispatch key>`; `-` = not offered to
 * that surface. A `-` on one side only is today's UI/dispatch disagreement, kept
 * on purpose (marked `ADR:`) until P3 decides it.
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
  return { onnxExecutionProviders: host.onnxExecutionProviders ?? [] }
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

const COREML_ON_NON_APPLE = ['coreml:all>-', 'coreml:gpu>-', 'coreml:cpu>-']
const OPENVINO_BASE = ['openvino:auto>-', 'openvino:cpu>-']

interface ExpectedAnswer {
  readonly runtimes: readonly RuntimeId[]
  readonly devices: readonly string[]
}

const EXPECTED: Readonly<Record<string, ExpectedAnswer>> = {
  'intel-igpu-dri': {
    runtimes: ['onnx', 'openvino'],
    devices: [
      'onnx:cpu>cpu',
      ...OPENVINO_BASE,
      'openvino:gpu>openvino:gpu',
      ...COREML_ON_NON_APPLE,
      'edgetpu:usb>-',
    ],
  },
  'intel-no-dri': {
    runtimes: ['onnx'],
    devices: [
      'onnx:cpu>cpu',
      ...OPENVINO_BASE,
      'openvino:->openvino:cpu', // ADR: dispatched, but the runtime is not "supported"
      ...COREML_ON_NON_APPLE,
      'edgetpu:usb>-',
    ],
  },
  // ADR: no code tells a Gen8 iGPU from a newer one; the OpenVINO GPU plugin does.
  'intel-gen8-legacy': {
    runtimes: ['onnx', 'openvino'],
    devices: [
      'onnx:cpu>cpu',
      ...OPENVINO_BASE,
      'openvino:gpu>openvino:gpu',
      ...COREML_ON_NON_APPLE,
      'edgetpu:usb>-',
    ],
  },
  'intel-igpu-npu': {
    runtimes: ['onnx', 'openvino'],
    devices: [
      'onnx:cpu>cpu',
      ...OPENVINO_BASE,
      'openvino:gpu>openvino:gpu',
      'openvino:npu>openvino:npu',
      ...COREML_ON_NON_APPLE,
      'edgetpu:usb>-',
    ],
  },
  'intel-npu-without-igpu': {
    runtimes: ['onnx'],
    devices: [
      'onnx:cpu>cpu',
      ...OPENVINO_BASE,
      'openvino:npu>-', // ADR: an NPU with no iGPU is offered and never dispatched
      ...COREML_ON_NON_APPLE,
      'edgetpu:usb>-',
    ],
  },
  'amd-apu-no-gpu-passed': {
    runtimes: ['onnx'],
    devices: [
      'onnx:cpu>cpu',
      ...OPENVINO_BASE,
      'openvino:->openvino:cpu',
      ...COREML_ON_NON_APPLE,
      'edgetpu:usb>-',
    ],
  },
  'amd-render-node': {
    runtimes: ['onnx', 'openvino'],
    devices: [
      'onnx:cpu>cpu',
      'onnx:webgpu>onnx:webgpu',
      'openvino:cpu>openvino:cpu',
      ...COREML_ON_NON_APPLE,
      'edgetpu:usb>-',
    ],
  },
  'linux-arm64': {
    runtimes: ['onnx'],
    devices: ['onnx:cpu>cpu', ...OPENVINO_BASE, ...COREML_ON_NON_APPLE, 'edgetpu:usb>-'],
  },
  'macos-apple-silicon': {
    runtimes: ['onnx', 'coreml'],
    devices: [
      'onnx:cpu>cpu',
      'onnx:coreml>-', // ADR: the ONNX CoreML EP is offered, never dispatched
      ...OPENVINO_BASE,
      'coreml:all>coreml:all',
      'coreml:ane>-',
      'coreml:gpu>-',
      'coreml:cpu>-',
      'edgetpu:usb>-',
    ],
  },
  'macos-intel': {
    runtimes: ['onnx', 'coreml'], // ADR: an Intel Mac is offered CoreML and dispatched nothing
    devices: ['onnx:cpu>cpu', ...OPENVINO_BASE, ...COREML_ON_NON_APPLE, 'edgetpu:usb>-'],
  },
  // ADR: an NVIDIA card with no CUDA EP leaves the node with the ONNX CPU only —
  // and, being an "accelerator", no OpenVINO CPU target for an OpenVINO-only model.
  'nvidia-openable': {
    runtimes: ['onnx'],
    devices: ['onnx:cpu>cpu', ...OPENVINO_BASE, ...COREML_ON_NON_APPLE, 'edgetpu:usb>-'],
  },
  'nvidia-openable-cuda-ep': {
    runtimes: ['onnx'],
    devices: [
      'onnx:cpu>cpu',
      'onnx:cuda>cuda:gpu',
      ...OPENVINO_BASE,
      ...COREML_ON_NON_APPLE,
      'edgetpu:usb>-',
    ],
  },
  // ADR: a Coral that is present and not openable still counts as an accelerator
  // for the OpenVINO CPU target, so this host gets none.
  'coral-present-not-openable': {
    runtimes: ['onnx'],
    devices: ['onnx:cpu>cpu', ...OPENVINO_BASE, ...COREML_ON_NON_APPLE, 'edgetpu:usb>-'],
  },
  'coral-usb-openable': {
    runtimes: ['onnx', 'edgetpu'],
    devices: ['onnx:cpu>cpu', ...OPENVINO_BASE, ...COREML_ON_NON_APPLE, 'edgetpu:usb>edgetpu:usb'],
  },
  'wsl2-nvidia': {
    runtimes: ['onnx'],
    devices: ['onnx:cpu>cpu', ...OPENVINO_BASE, ...COREML_ON_NON_APPLE, 'edgetpu:usb>-'],
  },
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

  it('no inventory yet: only the host-independent rows', () => {
    const answer = availableDevices(null, { onnxExecutionProviders: [] })
    expect(answer.runtimes).toEqual(['onnx'])
    expect(answer.devices.map(written)).toEqual([
      'onnx:cpu>cpu',
      'openvino:auto>-',
      'coreml:all>-',
      'edgetpu:usb>-',
    ])
  })

  it('a unit that is not openable never creates a device', () => {
    const host = HOSTS.find((h) => h.name === 'coral-usb-openable')
    if (host === undefined) throw new Error('fixture missing')
    const refused = {
      ...host.inventory,
      units: host.inventory.units.map((u) => (u.kind === 'tpu' ? { ...u, openable: false } : u)),
    }
    expect(availableDevices(refused, installedOf(host)).runtimes).toEqual(['onnx'])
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
