/**
 * The runtime → unit table (D1137): WHICH (runtime, device) pairs can run on
 * WHICH units. Pure data — {@link availableDevices} is the only reader, so a new
 * accelerator is a row here (plus an inventory detector), never a branch in
 * three functions.
 *
 * Every row below encodes a rule the per-vendor code used to carry; a row that
 * looks odd records today's answer on purpose (marked `ADR:`) and is changed in
 * a later phase, with its own spec, not silently here.
 *
 * Row order is the UI offer order within a runtime, and the tie-break of
 * dispatch scores.
 */
import type { ComputeInventory, ComputeUnitKind, ComputeVendor } from './compute-inventory.js'
import type { RuntimeId } from './runtime-capabilities.js'

/** The ONNX Runtime provider the CUDA device binds on (planning#605). */
export const ONNX_CUDA_EP = 'CUDAExecutionProvider'

/** A unit to look for. `openable` (the default) counts only a unit that can run. */
export interface UnitSpec {
  readonly kind: ComputeUnitKind
  readonly vendor?: ComputeVendor
  /** `any`: a unit present but not openable counts too (used by "no accelerator at all"). */
  readonly presence?: 'openable' | 'any'
}

export type HostPlatform = ComputeInventory['platform']
export type HostArch = ComputeInventory['arch']

/**
 * What must hold for a row (or a runtime) to apply. Every present field must
 * hold. With no inventory yet (the probe has not answered) a field that reads
 * the host is false; only `needsNo` can still hold.
 */
export interface HostCondition {
  readonly platform?: readonly HostPlatform[]
  readonly notPlatform?: readonly HostPlatform[]
  readonly arch?: HostArch
  /** Every unit listed is present. */
  readonly needs?: readonly UnitSpec[]
  /** At least one unit listed is present. */
  readonly needsAny?: readonly UnitSpec[]
  /** None of the units listed is present. */
  readonly needsNo?: readonly UnitSpec[]
  /** An installed ONNX Runtime execution provider. */
  readonly onnxProvider?: string
  /** The inventory exists at all. */
  readonly knownHost?: true
}

export interface UiOffer {
  readonly value: string
  readonly label: string
  /** Extra gating for the UI list only. */
  readonly when?: HostCondition
}

export type DispatchFormat = 'onnx' | 'coreml' | 'openvino' | 'tflite'

export interface DispatchBody {
  readonly backend: string
  readonly format: DispatchFormat
  readonly score: number
  /** Names the node-default entry this device belongs to (`scoreRuntimes`). */
  readonly reason: string
  readonly deviceMarker?: 'openvino-cpu-x64'
  /** Extra gating for dispatch only. */
  readonly when?: HostCondition
  /** Added to `score` when this holds. */
  readonly boost?: { readonly when: HostCondition; readonly add: number }
}

export interface DispatchOffer extends DispatchBody {
  readonly device: string
}

interface RuleBase {
  readonly id: string
  readonly runtime: RuntimeId
  /** The device exists on this host. */
  readonly when: HostCondition
}

/** One device with a fixed name. */
export interface FixedDeviceRule extends RuleBase {
  readonly ui?: UiOffer
  readonly dispatch?: DispatchOffer
}

/** One device PER openable Coral unit, named by its bus and ordinal. */
export interface PerCoralUnitRule extends RuleBase {
  readonly perCoralUnit: true
  readonly dispatch: DispatchBody
}

export type DeviceRule = FixedDeviceRule | PerCoralUnitRule

const GPU = (vendor: ComputeVendor): UnitSpec => ({ kind: 'gpu', vendor })
const NPU = (vendor: ComputeVendor): UnitSpec => ({ kind: 'npu', vendor })

/** Any accelerator at all, counted even when not openable (D393: present is present). */
const ANY_ACCELERATOR: readonly UnitSpec[] = [
  { kind: 'gpu', presence: 'any' },
  { kind: 'npu', presence: 'any' },
  { kind: 'tpu', presence: 'any' },
]

const INTEL_OPENVINO = 'Intel OpenVINO'

export const DEVICE_RULES: readonly DeviceRule[] = [
  // ---- onnx ---------------------------------------------------------------
  {
    id: 'onnx:cpu',
    runtime: 'onnx',
    when: {},
    ui: { value: 'cpu', label: 'CPU' },
    dispatch: {
      backend: 'cpu',
      device: 'cpu',
      format: 'onnx',
      score: 50,
      reason: 'CPU (Python ONNX Runtime)',
    },
  },
  {
    // Gated on the EP, never on the card alone: without it the pool binds the
    // CPU provider and a `cuda` device would be the CPU under another name.
    id: 'onnx:cuda',
    runtime: 'onnx',
    when: { needs: [GPU('nvidia')], onnxProvider: ONNX_CUDA_EP },
    ui: { value: 'cuda', label: 'CUDA' },
    dispatch: {
      backend: 'cuda',
      device: 'gpu',
      format: 'onnx',
      score: 85,
      reason: 'NVIDIA CUDA (Python ONNX Runtime)',
    },
  },
  {
    // Linux only: the WebGPU EP package is provisioned there (runtime-packages.ts).
    id: 'onnx:webgpu',
    runtime: 'onnx',
    when: { needs: [GPU('amd')], platform: ['linux'] },
    ui: { value: 'webgpu', label: 'WebGPU (AMD iGPU)' },
    dispatch: {
      backend: 'onnx',
      device: 'webgpu',
      format: 'onnx',
      score: 75,
      reason: 'ONNX WebGPU (AMD iGPU)',
    },
  },
  {
    // ADR: offered in the UI, never dispatched.
    id: 'onnx:coreml-ep',
    runtime: 'onnx',
    when: { needs: [NPU('apple')] },
    ui: { value: 'coreml', label: 'CoreML EP' },
  },

  // ---- openvino -----------------------------------------------------------
  {
    // ADR: `auto` is offered, never dispatched.
    id: 'openvino:auto',
    runtime: 'openvino',
    when: { needsNo: [GPU('amd')] },
    ui: { value: 'auto', label: 'Auto' },
  },
  {
    // ADR: offered on any known host, dispatched only in the two rows below.
    id: 'openvino:cpu-ui',
    runtime: 'openvino',
    when: { knownHost: true, needsNo: [GPU('amd')] },
    ui: { value: 'cpu', label: 'CPU' },
  },
  {
    // AMD: the int8 IRs run on the CPU (Zen4 VNNI); there is no GPU/NPU device yet.
    id: 'openvino:cpu-amd',
    runtime: 'openvino',
    when: { needs: [GPU('amd')] },
    ui: { value: 'cpu', label: 'CPU' },
    dispatch: {
      backend: 'openvino',
      device: 'cpu',
      format: 'openvino',
      score: 65,
      reason: 'OpenVINO CPU (AMD x64)',
    },
  },
  {
    // An x86-64 host with NO accelerator at all: the plugin runs on any x64 CPU,
    // so a model that ships only an OpenVINO build has a device here. A node
    // with an accelerator already has its own pools. Below the onnx floor: a
    // TARGET for such a model, never the default. Presence is the architecture,
    // never a CPU name.
    // ADR: a Coral or an NVIDIA card that cannot run still counts as an
    // accelerator here, so such a host gets no OpenVINO CPU device.
    id: 'openvino:cpu-x64',
    runtime: 'openvino',
    when: { arch: 'x64', notPlatform: ['darwin'], needsNo: ANY_ACCELERATOR },
    dispatch: {
      backend: 'openvino',
      device: 'cpu',
      format: 'openvino',
      score: 45,
      reason: 'OpenVINO CPU (x64)',
      deviceMarker: 'openvino-cpu-x64',
    },
  },
  {
    id: 'openvino:gpu',
    runtime: 'openvino',
    when: { needs: [GPU('intel')] },
    ui: { value: 'gpu', label: 'GPU' },
    dispatch: {
      backend: 'openvino',
      device: 'gpu',
      format: 'openvino',
      score: 80,
      reason: INTEL_OPENVINO,
      boost: { when: { needs: [NPU('intel')] }, add: 10 },
    },
  },
  {
    // The NPU is faster for int8 detection and frees the GPU: scored above it.
    // ADR: dispatched only beside an Intel iGPU; offered in the UI regardless.
    id: 'openvino:npu',
    runtime: 'openvino',
    when: { needs: [NPU('intel')] },
    ui: { value: 'npu', label: 'NPU' },
    dispatch: {
      backend: 'openvino',
      device: 'npu',
      format: 'openvino',
      score: 92,
      reason: INTEL_OPENVINO,
      when: { needs: [GPU('intel')] },
    },
  },

  // ---- coreml -------------------------------------------------------------
  {
    // ADR: offered on every darwin host (an Intel Mac too), dispatched on arm64 only.
    id: 'coreml:all',
    runtime: 'coreml',
    when: {},
    ui: { value: 'all', label: 'All (ANE + GPU + CPU)' },
    dispatch: {
      backend: 'coreml',
      device: 'all',
      format: 'coreml',
      score: 95,
      reason: 'Apple Neural Engine (Python CoreML)',
      when: { platform: ['darwin'], arch: 'arm64' },
    },
  },
  {
    id: 'coreml:ane',
    runtime: 'coreml',
    when: { needs: [NPU('apple')] },
    ui: { value: 'ane', label: 'Apple Neural Engine' },
  },
  {
    id: 'coreml:gpu',
    runtime: 'coreml',
    when: { knownHost: true },
    ui: { value: 'gpu', label: 'GPU' },
  },
  {
    id: 'coreml:cpu',
    runtime: 'coreml',
    when: { knownHost: true },
    ui: { value: 'cpu', label: 'CPU' },
  },

  // ---- edgetpu ------------------------------------------------------------
  {
    // One pool per usable Coral, USB then PCIe. A unit present but not openable
    // is in the inventory and never offered.
    id: 'edgetpu:unit',
    runtime: 'edgetpu',
    when: { needs: [{ kind: 'tpu' }] },
    perCoralUnit: true,
    dispatch: {
      backend: 'edgetpu',
      format: 'tflite',
      score: 70,
      reason: 'Coral Edge TPU (Python LiteRT)',
    },
  },
  {
    // The runtime is withheld without a usable unit, but its device list is
    // never empty: a stored `usb` choice still renders.
    id: 'edgetpu:placeholder',
    runtime: 'edgetpu',
    when: { needsNo: [{ kind: 'tpu' }] },
    ui: { value: 'usb', label: 'Coral USB' },
  },
]

/** Which runtimes a host supports. `onnx` is the universal floor. */
export const RUNTIME_SUPPORT: ReadonlyArray<{
  readonly runtime: RuntimeId
  readonly when: HostCondition
}> = [
  { runtime: 'onnx', when: {} },
  {
    // x86-64 Linux/Windows with an Intel or AMD iGPU. ADR: an Intel NPU alone,
    // or a bare x64 host, does not support the runtime although dispatch offers
    // `openvino:cpu` to the latter.
    runtime: 'openvino',
    when: { arch: 'x64', notPlatform: ['darwin'], needsAny: [GPU('intel'), GPU('amd')] },
  },
  { runtime: 'coreml', when: { platform: ['darwin'] } },
  { runtime: 'edgetpu', when: { needs: [{ kind: 'tpu' }] } },
]
