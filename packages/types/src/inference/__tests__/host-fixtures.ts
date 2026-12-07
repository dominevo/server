/**
 * Simulated hosts for the accelerator matrix (D1137). Each host is a
 * {@link ComputeInventory} written by hand, exactly the units the P1 probe
 * yields for that machine. Nothing here reads os, /dev, sysfs or a binary: the
 * matrix answers the same on any CI host.
 */
import {
  hardwareInfoFromInventory,
  type ComputeInventory,
  type ComputeUnit,
  type HostMemory,
} from '../compute-inventory.js'
import { describeNvidia } from '../runtime-capabilities.js'
import type { HardwareInfo } from '../../interfaces/platform.js'
import type { AcceleratorCompute } from '../../pipeline/auto-tune/accelerator-compute.js'

export interface HostFixture {
  readonly name: string
  readonly inventory: ComputeInventory
  /** ONNX Runtime execution providers the node reports; null = not reported. */
  readonly onnxExecutionProviders: readonly string[] | null
  /** The ONNX WebGPU plugin EP is installed and its adapter opened (the accelerator facts say so). */
  readonly webgpuAdapter: boolean
}

const MEMORY: HostMemory = {
  cpuCores: 8,
  totalRAM_MB: 16384,
  availableRAM_MB: 8192,
}

function cpu(vendor: ComputeUnit['vendor'], model: string): ComputeUnit {
  return {
    id: 'cpu',
    kind: 'cpu',
    vendor,
    model,
    openable: true,
    evidence: 'host cpu',
  }
}

function gpu(vendor: ComputeUnit['vendor'], id: string, model: string): ComputeUnit {
  return {
    id,
    kind: 'gpu',
    vendor,
    model,
    openable: true,
    evidence: `fixture ${id}`,
  }
}

function npu(vendor: ComputeUnit['vendor'], id: string, model: string): ComputeUnit {
  return {
    id,
    kind: 'npu',
    vendor,
    model,
    openable: true,
    evidence: `fixture ${id}`,
  }
}

function coral(openable: boolean): ComputeUnit {
  return {
    id: 'tpu:usb:0',
    kind: 'tpu',
    vendor: 'google',
    model: 'Coral USB Accelerator',
    bus: 'usb',
    openable,
    ...(openable ? {} : { unavailableReason: 'device-not-accessible' as const }),
    evidence: 'fixture usb 18d1:9302',
  }
}

function host(
  name: string,
  platform: ComputeInventory['platform'],
  arch: ComputeInventory['arch'],
  units: readonly ComputeUnit[],
  onnxExecutionProviders: readonly string[] | null = null,
  webgpuAdapter = false,
): HostFixture {
  return {
    name,
    inventory: { platform, arch, units: [...units] },
    onnxExecutionProviders,
    webgpuAdapter,
  }
}

const INTEL_I7 = 'Intel(R) Core(TM) i7-1260P'
const INTEL_ULTRA = 'Intel(R) Core(TM) Ultra 7 155H'
const AMD_APU = 'AMD Ryzen 7 7840U w/ Radeon 780M Graphics'

export const HOSTS: readonly HostFixture[] = [
  host('intel-igpu-dri', 'linux', 'x64', [
    cpu('intel', INTEL_I7),
    gpu('intel', 'gpu:renderD128', 'Intel iGPU (renderD128)'),
  ]),
  host('intel-no-dri', 'linux', 'x64', [cpu('intel', INTEL_I7)]),
  host('intel-gen8-legacy', 'linux', 'x64', [
    cpu('intel', 'Intel(R) Core(TM) i5-5200U'),
    gpu('intel', 'gpu:renderD128', 'Intel iGPU (renderD128)'),
  ]),
  host('intel-igpu-npu', 'linux', 'x64', [
    cpu('intel', INTEL_ULTRA),
    gpu('intel', 'gpu:renderD128', 'Intel iGPU (renderD128)'),
    npu('intel', 'npu:accel0', 'Intel AI Boost NPU'),
  ]),
  host('intel-npu-without-igpu', 'linux', 'x64', [
    cpu('intel', INTEL_ULTRA),
    npu('intel', 'npu:accel0', 'Intel AI Boost NPU'),
  ]),
  host('amd-apu-no-gpu-passed', 'linux', 'x64', [cpu('amd', AMD_APU)]),
  host('amd-render-node', 'linux', 'x64', [
    cpu('amd', AMD_APU),
    gpu('amd', 'gpu:renderD128', 'AMD Radeon 780M'),
  ]),
  host(
    'amd-render-node-webgpu-adapter',
    'linux',
    'x64',
    [cpu('amd', AMD_APU), gpu('amd', 'gpu:renderD128', 'AMD Radeon 780M')],
    null,
    true,
  ),
  host(
    'intel-igpu-webgpu-adapter',
    'linux',
    'x64',
    [cpu('intel', INTEL_I7), gpu('intel', 'gpu:renderD128', 'Intel iGPU (renderD128)')],
    null,
    true,
  ),
  host('intel-and-amd-gpu', 'linux', 'x64', [
    cpu('intel', INTEL_I7),
    gpu('intel', 'gpu:renderD128', 'Intel iGPU (renderD128)'),
    gpu('amd', 'gpu:renderD129', 'AMD Radeon RX 6600'),
  ]),
  host('amd-dgpu-intel-npu', 'linux', 'x64', [
    cpu('intel', INTEL_ULTRA),
    gpu('amd', 'gpu:renderD128', 'AMD Radeon RX 6600'),
    npu('intel', 'npu:accel0', 'Intel AI Boost NPU'),
  ]),
  host('linux-arm64', 'linux', 'arm64', [cpu('unknown', 'Cortex-A76')]),
  host('macos-apple-silicon', 'darwin', 'arm64', [
    cpu('apple', 'Apple M2 Pro'),
    gpu('apple', 'gpu:apple', 'Apple Silicon GPU'),
    npu('apple', 'npu:apple-ane', 'Apple Neural Engine'),
  ]),
  host('macos-intel', 'darwin', 'x64', [cpu('intel', 'Intel(R) Core(TM) i7-9750H')]),
  host('nvidia-openable', 'linux', 'x64', [
    cpu('intel', INTEL_I7),
    gpu('nvidia', 'gpu:nvidia0', 'NVIDIA GeForce RTX 3060'),
  ]),
  host(
    'nvidia-openable-cuda-ep',
    'linux',
    'x64',
    [cpu('intel', INTEL_I7), gpu('nvidia', 'gpu:nvidia0', 'NVIDIA GeForce RTX 3060')],
    ['CUDAExecutionProvider', 'CPUExecutionProvider'],
  ),
  host('coral-present-not-openable', 'linux', 'x64', [cpu('intel', INTEL_I7), coral(false)]),
  host('coral-usb-openable', 'linux', 'x64', [cpu('intel', INTEL_I7), coral(true)]),
  host(
    'wsl2-nvidia-cuda-ep',
    'linux',
    'x64',
    [cpu('intel', INTEL_I7), gpu('nvidia', 'gpu:dxg', 'NVIDIA GeForce RTX 3060')],
    ['CUDAExecutionProvider', 'CPUExecutionProvider'],
  ),
  host('wsl2-nvidia', 'linux', 'x64', [
    cpu('intel', INTEL_I7),
    gpu('nvidia', 'gpu:dxg', 'NVIDIA GeForce RTX 3060'),
  ]),
]

const WEBGPU_FACTS: AcceleratorCompute = {
  deviceKey: 'onnx:webgpu',
  fullDeviceName: null,
  executionUnits: null,
  clockMHz: null,
  gops: null,
  architecture: null,
  npuName: null,
  tops: null,
  vendor: null,
  webgpuArchitecture: 'rdna-3',
  webgpuDevice: 'gfx1103',
  computeUnits: null,
}

export function hostNamed(name: string): HostFixture {
  const found = HOSTS.find((h) => h.name === name)
  if (found === undefined) throw new Error(`no host fixture ${name}`)
  return found
}

/** The legacy HardwareInfo the views take, derived from a fixture's inventory. */
export function hardwareOfHost(fx: HostFixture): HardwareInfo {
  const base = hardwareInfoFromInventory(fx.inventory, MEMORY)
  const hw = fx.webgpuAdapter ? { ...base, accelerators: [WEBGPU_FACTS] } : base
  const nvidia = fx.inventory.units.find((u) => u.kind === 'gpu' && u.vendor === 'nvidia')
  if (nvidia === undefined || !nvidia.openable) return hw
  return {
    ...hw,
    nvidia: describeNvidia({ name: nvidia.model ?? 'NVIDIA GPU' }, fx.onnxExecutionProviders),
  }
}
