// Hardware-driven Runtime Registry — detection-pipeline local view.
//
// Support/devices/format rules are DELEGATED to `@dominevo/types`
// (`inference/runtime-capabilities`), which is the single source of truth.
// This module retains ONLY the detection-specific per-runtime data:
//   - `pythonRequirements`: the requirements files to install
//   - `tuning`: inference-pool knobs (concurrency, batchMode, …)
//
// Callers continue to import `supportedRuntimes`, `runtimeDevices`,
// `defaultDeviceFor`, `RuntimeId`, `DeviceOption` from here without change —
// they are re-exported (or thin adapters) forwarding to the shared rules.

import {
  supportedRuntimes as sharedSupportedRuntimes,
  runtimeDevices as sharedRuntimeDevices,
  defaultDeviceFor as sharedDefaultDeviceFor,
  type RuntimeId,
  type DeviceOption,
} from '@dominevo/types'
import {
  hardwareInfoOfSlots,
  hasUnit,
  hostFactsOfSlots,
  type HardwareInfo,
  type HardwareSlots,
} from '@dominevo/types'
import type { PoolBatchMode, PoolTuning } from './engine/shared-inference-pool.js'

// ---------------------------------------------------------------------------
// Re-export shared types so existing importers keep working
// ---------------------------------------------------------------------------

export type { RuntimeId, DeviceOption, PoolBatchMode }

/**
 * The COMPLETE provisioning of one inference pool of a given runtime: the
 * Python-side worker thread count (`concurrency`), the number of independent
 * pool subprocesses (`numWorkers`), and the batch-dispatch tuning.
 *
 * Every field is required. The former `Record<string, number | string>` bag let
 * a missing key fall through to whatever default the reader happened to carry,
 * which is how `openvino` ended up running with `onnx`'s numbers: the defaults
 * lived in two places (this table AND `engine-factory`) and only one of them was
 * keyed by the pool's own runtime.
 */
export interface RuntimePoolProfile extends PoolTuning {
  /** Python-side prepare/predict thread-pool size inside ONE pool subprocess. */
  readonly concurrency: number
  /** Independent Python pool subprocesses. RAM scales linearly with this. */
  readonly numWorkers: number
}

// ---------------------------------------------------------------------------
// Local adapter types
//
// `ProbedHardware` and `RuntimeEnv` are thin local shapes used throughout this
// package. They intentionally carry only the fields the hardware-detection logic
// needs (npu/gpu, platform, arch). The shared rules take `HardwareInfo | null`
// directly; the two helpers below bridge the gap without touching call sites.
// ---------------------------------------------------------------------------

/**
 * What a node's probe reported, in the slot shape older nodes still send. It is
 * never read here: `@dominevo/types` turns it into units (the compat boundary,
 * D1137) and every question below is asked of the units.
 */
export type ProbedHardware = HardwareSlots

export interface RuntimeEnv {
  readonly platform: NodeJS.Platform
  readonly arch: string
  readonly hardware: ProbedHardware | null
}

// ---------------------------------------------------------------------------
// Adapters: local shapes -> HardwareInfo
//
// `platform` + `arch` are AUTHORITATIVE — they come from the running process
// (`process.platform`/`arch`), which is deterministic and never wrong. They are
// kept even when the async probe has not answered yet (`hardware` null → the
// units are `unprobed`) so the runtime pick is correct AT BOOT without waiting
// on the probe: a darwin node is ALWAYS coreml-capable. Only the unit-dependent
// choices (openvino needs an Intel iGPU, cuda needs nvidia) require the probe —
// and those nodes converge once it answers.
// ---------------------------------------------------------------------------

export function envToHardwareInfo(env: RuntimeEnv): HardwareInfo {
  return hardwareInfoOfSlots(env.hardware, env)
}

/** The host a hardware report belongs to; absent = the running process. */
export interface HostIdentity {
  readonly platform: string
  readonly arch: string
}

function probedToHardwareInfo(hw: ProbedHardware | null, host?: HostIdentity): HardwareInfo | null {
  if (!hw) return null
  return hardwareInfoOfSlots(hw, host ?? { platform: process.platform, arch: process.arch })
}

// ---------------------------------------------------------------------------
// Detection-specific per-runtime data
// ---------------------------------------------------------------------------

interface RuntimeDetail {
  readonly label: string
  readonly pythonRequirements: readonly string[]
  readonly tuning: RuntimePoolProfile
}

/**
 * THE per-runtime pool provisioning registry — the single source for every
 * pool's concurrency / worker count / batch tuning, keyed by the runtime THAT
 * POOL runs. `engine-factory` used to carry a second, parallel copy of these
 * defaults; it no longer does.
 *
 * `windowMs` / `maxBatchSize` are inert unless `batchMode !== 'none'`, and
 * `numStreams` / `intraOpThreads` are inert at 0 (the runtime picks) — they are
 * still spelled out per row so a reader never has to guess which default a
 * missing key would have hit.
 *
 * `batchMode` / `maxBatchSize` are REQUEST GROUPING, not shape. Whether a graph
 * may keep a dynamic batch axis is a hardware fact derived at load from the
 * (engine, device) pair — `_static_batch_required` in `inference_pool.py`, D202 —
 * and appears nowhere in this registry, in the catalog, or in any operator knob.
 */
const RUNTIME_DETAIL: Record<RuntimeId, RuntimeDetail> = {
  onnx: {
    label: 'ONNX Runtime',
    pythonRequirements: ['requirements.txt', 'requirements-onnxruntime.txt'],
    // concurrency 4: `InferenceSession.run` is thread-safe and the native thread
    // pool schedules concurrent runs across cores (matrix sweep 2026-04-26).
    tuning: {
      concurrency: 4,
      numWorkers: 1,
      batchMode: 'list',
      windowMs: 2,
      maxBatchSize: 8,
      numStreams: 0,
      intraOpThreads: 0,
    },
  },
  openvino: {
    label: 'OpenVINO',
    pythonRequirements: ['requirements.txt', 'requirements-openvino.txt'],
    // concurrency 1 since 2026-06-24: OpenVINO manages its OWN infer-request
    // pool internally, so extra Python worker threads only add contention on the
    // one physical accelerator the pool is bound to (iGPU, NPU or CPU).
    tuning: {
      concurrency: 1,
      numWorkers: 1,
      batchMode: 'none',
      windowMs: 2,
      maxBatchSize: 8,
      numStreams: 0,
      intraOpThreads: 0,
    },
  },
  coreml: {
    label: 'CoreML',
    pythonRequirements: ['requirements.txt', 'requirements-coreml.txt'],
    // CoreML serialises per model context, so concurrency stays at 1.
    tuning: {
      concurrency: 1,
      numWorkers: 1,
      batchMode: 'none',
      windowMs: 8,
      maxBatchSize: 8,
      numStreams: 0,
      intraOpThreads: 0,
    },
  },
  edgetpu: {
    label: 'Coral Edge TPU',
    // LiteRT interpreter is pip-installed; the libedgetpu delegate is a native
    // library the deps downloader stages beside it (requirements-edgetpu.txt).
    pythonRequirements: ['requirements.txt', 'requirements-edgetpu.txt'],
    // The Coral is a single USB hardware context — all predicts serialise
    // through one delegate lock, so extra workers/batching add no throughput.
    // A second physical Coral is a SEPARATE pool (`edgetpu:usb:1`), each with
    // its own single worker; it is never more workers on one unit.
    tuning: {
      concurrency: 1,
      numWorkers: 1,
      batchMode: 'none',
      windowMs: 2,
      maxBatchSize: 8,
      numStreams: 0,
      intraOpThreads: 0,
    },
  },
}

// ---------------------------------------------------------------------------
// Public API — support/devices/format: delegate to shared rules
// ---------------------------------------------------------------------------

/**
 * Returns the list of supported runtime IDs for the given hardware env.
 * Delegates to `@dominevo/types` `supportedRuntimes`.
 */
export function supportedRuntimes(env: RuntimeEnv): readonly RuntimeId[] {
  return sharedSupportedRuntimes(envToHardwareInfo(env))
}

/**
 * Returns the device options for a given runtime and probed hardware.
 * Delegates to `@dominevo/types` `runtimeDevices`.
 */
export function runtimeDevices(
  id: RuntimeId,
  hardware: ProbedHardware | null,
  host?: HostIdentity,
): readonly DeviceOption[] {
  return sharedRuntimeDevices(id, probedToHardwareInfo(hardware, host))
}

/**
 * Returns the default device string for a given runtime.
 * Delegates to `@dominevo/types` `defaultDeviceFor`.
 */
export function defaultDeviceFor(id: RuntimeId): string {
  return sharedDefaultDeviceFor(id)
}

/** Model format for each inference runtime supported by the detection pipeline. */
const RUNTIME_FORMAT: Record<RuntimeId, 'onnx' | 'openvino' | 'coreml' | 'tflite'> = {
  onnx: 'onnx',
  openvino: 'openvino',
  coreml: 'coreml',
  edgetpu: 'tflite',
}

/**
 * Returns the model format required for a given runtime.
 * Returns the locally-typed format string ('onnx' | 'openvino' | 'coreml' | 'tflite')
 * matching the engine-provisioner's own ModelFormat type.
 */
export function modelFormatFor(id: RuntimeId): 'onnx' | 'openvino' | 'coreml' | 'tflite' {
  return RUNTIME_FORMAT[id]
}

// ---------------------------------------------------------------------------
// Detection-specific accessors
// ---------------------------------------------------------------------------

/** What decides which ONNX Runtime wheel a node installs. */
export interface RequirementsContext {
  /** The node has an NVIDIA unit — PRESENT whether or not the CUDA EP exists yet. */
  readonly nvidiaPresent: boolean
  /**
   * `DOMINEVO_ORT_WHEELHOUSE`: the directory an nvidia image bakes its
   * `onnxruntime-gpu` wheel into; null on every other image.
   */
  readonly ortWheelhouse: string | null
}

/**
 * The requirement files for one runtime. `onnx` on a node that has an NVIDIA
 * card AND the baked wheelhouse installs `onnxruntime-gpu` from it instead of
 * the CPU wheel: the two ship the same module, so the CPU wheel would shadow the
 * CUDA execution provider and `nvidia.usable` could never turn true. The card
 * alone is not enough (no wheelhouse = no wheel to install).
 */
export function pythonRequirementsFor(id: RuntimeId, ctx?: RequirementsContext): readonly string[] {
  const files = RUNTIME_DETAIL[id].pythonRequirements
  if (id !== 'onnx' || !ctx || !ctx.nvidiaPresent || !ctx.ortWheelhouse) return files
  return files.map((f) =>
    f === 'requirements-onnxruntime.txt' ? 'requirements-onnxruntime-gpu.txt' : f,
  )
}

/**
 * pip distributions a requirements file must not share a node with: the CPU and
 * the CUDA onnxruntime wheels both ship the `onnxruntime/` module, so
 * installing one over the other leaves a mixed directory. Passed to the deps
 * manager, which uninstalls a found conflict and reinstalls the file — in both
 * directions (a node entering and a node leaving an nvidia image).
 */
const EXCLUSIVE_DISTRIBUTIONS: Readonly<Record<string, readonly string[]>> = {
  'requirements-onnxruntime.txt': ['onnxruntime-gpu'],
  'requirements-onnxruntime-gpu.txt': ['onnxruntime'],
}

export function exclusiveDistributionsFor(requirementsFile: string): readonly string[] {
  return EXCLUSIVE_DISTRIBUTIONS[requirementsFile] ?? []
}

/**
 * The pool provisioning for ONE runtime. Callers must pass the runtime of the
 * pool they are provisioning — never the node's default runtime. See
 * `engine/pool-provisioning.ts` for the resolver that layers an operator
 * override on top of this.
 */
export function tuningFor(id: RuntimeId): RuntimePoolProfile {
  return RUNTIME_DETAIL[id].tuning
}

export function runtimeLabel(id: RuntimeId): string {
  return RUNTIME_DETAIL[id].label
}

/**
 * Proactive-install hint kept for back-compat (re-exported from index.ts).
 * Intel on Linux warrants OpenVINO for iGPU/NPU; AMD on Linux warrants it for
 * the CPU device (int8 IRs on Zen4 VNNI). coremltools covers macOS; NVIDIA
 * stays on ORT CUDA.
 */
export function shouldInstallOpenvino(
  env: ProbedHardware & { readonly platform: string },
): boolean {
  if (env.platform === 'darwin') return false
  const units = unitsOf(env)
  return (
    hasUnit(units, 'gpu', 'intel') || hasUnit(units, 'npu', 'intel') || hasUnit(units, 'gpu', 'amd')
  )
}

/**
 * Proactive-install hint for the ONNX WebGPU plugin EP (AMD iGPU on Linux).
 */
export function shouldInstallWebgpu(env: ProbedHardware & { readonly platform: string }): boolean {
  return env.platform === 'linux' && hasUnit(unitsOf(env), 'gpu', 'amd')
}

function unitsOf(env: ProbedHardware & { readonly platform: string }) {
  return (
    hostFactsOfSlots(env, { platform: env.platform, arch: process.arch }).inventory?.units ?? []
  )
}

/** Does the node have an NVIDIA unit, usable or not (the wheel choice rests on presence). */
export function hasNvidiaUnit(hardware: ProbedHardware | null): boolean {
  if (hardware === null) return false
  return hasUnit(
    hostFactsOfSlots(hardware, { platform: process.platform, arch: process.arch }).inventory
      ?.units ?? [],
    'gpu',
    'nvidia',
  )
}
