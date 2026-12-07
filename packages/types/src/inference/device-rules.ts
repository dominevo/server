/**
 * The runtime → unit table (D1137): WHICH (runtime, device) pairs can run on
 * WHICH units. Pure data — {@link availableDevices} is the only reader, so a new
 * accelerator is a row here (plus an inventory detector), never a branch in
 * three functions.
 *
 * The rule every row follows (D1137): a unit exists only if it opens, the CPU
 * always exists, a runtime is offered only when installed on the node AND it has
 * at least one device, and the UI list, the node default and dispatch are read
 * from the same answer. A row that offers a device the UI shows and dispatch
 * never addresses says why, in a comment, next to it.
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
  /** `any`: a unit present but not openable counts too. */
  readonly presence?: 'openable' | 'any'
  /** The unit counts only while this ONNX Runtime execution provider is installed. */
  readonly onnxProvider?: string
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
  /** The ONNX WebGPU plugin EP is installed and an adapter opened (the accelerator facts name it). */
  readonly webgpuAdapter?: true
  /** The inventory exists at all. */
  readonly knownHost?: true
}

export interface UiOffer {
  readonly value: string
  readonly label: string
  /** Extra gating for the UI list only. */
  readonly when?: HostCondition
  /**
   * The entry names no unit: it exists only while a sibling device of the same
   * runtime is dispatchable (`auto` = "let the runtime pick among them").
   */
  readonly alias?: true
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
  /**
   * A device the table no longer OFFERS here but that still opens: an operator
   * pin on it keeps dispatching while this holds (D1137). Never lists it.
   */
  readonly pinWhen?: HostCondition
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

/**
 * Units that already run their own pool. The OpenVINO CPU target is for a host
 * with none of them: a model that ships only an OpenVINO build still has a
 * device there, and a node with an accelerator keeps its own pools. A unit that
 * does not open is no pool (D1137), and an NVIDIA card is one only with its EP.
 */
const OWN_POOL_UNITS: readonly UnitSpec[] = [
  GPU('intel'),
  GPU('amd'),
  NPU('intel'),
  { kind: 'tpu' },
  { kind: 'gpu', vendor: 'nvidia', onnxProvider: ONNX_CUDA_EP },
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
    // Gated on the installed plugin EP and an adapter that opened, never on the
    // GPU vendor: the accelerator facts name the adapter only after the plugin
    // answered for it. The package is provisioned on Linux (runtime-packages.ts).
    id: 'onnx:webgpu',
    runtime: 'onnx',
    when: { webgpuAdapter: true },
    ui: { value: 'webgpu', label: 'WebGPU' },
    dispatch: {
      backend: 'onnx',
      device: 'webgpu',
      format: 'onnx',
      score: 75,
      reason: 'ONNX WebGPU',
    },
  },

  // ---- openvino -----------------------------------------------------------
  {
    // D1137: `auto` names no unit — it lets OpenVINO pick among the devices
    // below, and is the node's default device string. It exists only while one
    // of them does.
    id: 'openvino:auto',
    runtime: 'openvino',
    when: {},
    ui: { value: 'auto', label: 'Auto', alias: true },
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
    // An x86-64 host with no unit that runs its own pool (OWN_POOL_UNITS): the
    // plugin runs on any x64 CPU, so a model that ships only an OpenVINO build
    // has a device here. Below the onnx floor: a TARGET for such a model, never
    // the default. Presence is the architecture, never a CPU name.
    id: 'openvino:cpu-x64',
    runtime: 'openvino',
    when: { arch: 'x64', notPlatform: ['darwin'], needsNo: OWN_POOL_UNITS },
    // The plugin runs on any x64 CPU: a stored pin on it survives a host that
    // gained an accelerator of its own (an Intel iGPU, an NPU).
    pinWhen: { arch: 'x64', notPlatform: ['darwin'] },
    ui: { value: 'cpu', label: 'CPU' },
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
    // D1137: no code tells a Gen8 iGPU from a newer one by its device node; the
    // OpenVINO GPU plugin does when the pool opens it, so the unit is offered.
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
    // Dispatched whenever it opens, with or without an iGPU.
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
    },
  },

  // ---- coreml -------------------------------------------------------------
  {
    id: 'coreml:all',
    runtime: 'coreml',
    when: { platform: ['darwin'], arch: 'arm64' },
    ui: { value: 'all', label: 'All (ANE + GPU + CPU)' },
    dispatch: {
      backend: 'coreml',
      device: 'all',
      format: 'coreml',
      score: 95,
      reason: 'Apple Neural Engine (Python CoreML)',
    },
  },
  // D1137: `ane`, `gpu` and `cpu` are not pools: they pick which units the ONE
  // CoreML pool computes on, a pin the operator may store. Dispatch addresses
  // the pool as `all` and the pin narrows it, so these have no dispatch entry.
  {
    id: 'coreml:ane',
    runtime: 'coreml',
    when: { platform: ['darwin'], arch: 'arm64', needs: [NPU('apple')] },
    ui: { value: 'ane', label: 'Apple Neural Engine' },
  },
  {
    id: 'coreml:gpu',
    runtime: 'coreml',
    when: { platform: ['darwin'], arch: 'arm64' },
    ui: { value: 'gpu', label: 'GPU' },
  },
  {
    id: 'coreml:cpu',
    runtime: 'coreml',
    when: { platform: ['darwin'], arch: 'arm64' },
    ui: { value: 'cpu', label: 'CPU' },
  },

  // ---- edgetpu ------------------------------------------------------------
  {
    // One pool per usable Coral, USB then PCIe. A unit present but not openable
    // is in the inventory and never offered; with none, there is no entry at all.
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
]

/**
 * Which runtimes a host can install, before any unit is looked at (D1137). A
 * runtime is OFFERED only when it is installable here AND at least one device
 * of it exists — `availableDevices` applies the second half.
 */
export const RUNTIME_HOSTS: ReadonlyArray<{
  readonly runtime: RuntimeId
  readonly when: HostCondition
}> = [
  { runtime: 'onnx', when: {} },
  // The OpenVINO plugin runs on an x86-64 Linux or Windows host (provisioned there).
  { runtime: 'openvino', when: { arch: 'x64', notPlatform: ['darwin'] } },
  // CoreML: Apple Silicon only (an Intel Mac has neither the ANE nor the pool).
  { runtime: 'coreml', when: { platform: ['darwin'], arch: 'arm64' } },
  // The Coral libraries are not host-bound; the unit decides.
  { runtime: 'edgetpu', when: {} },
]
