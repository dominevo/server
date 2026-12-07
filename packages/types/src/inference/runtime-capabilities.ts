/**
 * Hardware-driven inference runtime capabilities — SINGLE SOURCE OF TRUTH.
 *
 * Pure module: no I/O, no subprocess, no Python import.
 * Consumed by both `platform-probe` (@dominevo/server/system) and
 * `detection-pipeline` (@dominevo/addon-pipeline).
 *
 * Do NOT import from @dominevo/server/system or @dominevo/addon-pipeline.
 */

import type { ModelFormat } from '../types/models.js'
import type { HardwareInfo, NvidiaInfo, PlatformScore } from '../interfaces/platform.js'
import { formatForRuntime } from '../utils/runtime-mapping.js'
import {
  availableDevices,
  hostFactsOfHardware,
  pinnedDevices,
  type AvailableDevices,
} from './available-devices.js'
import { ONNX_CUDA_EP } from './device-rules.js'

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type RuntimeId = 'onnx' | 'openvino' | 'coreml' | 'edgetpu'

export interface DeviceOption {
  readonly value: string
  readonly label: string
}

export interface InferenceDeviceDescriptor {
  /** Stable per-node device id, e.g. `openvino:gpu`, `edgetpu:usb`, `cpu`. */
  readonly key: string
  readonly backend: string
  readonly device: string
  readonly format: ModelFormat
  readonly runtime: 'python'
  readonly score: number
  readonly available: boolean
}

/** The probe's facts about an NVIDIA card, before its usability is judged. */
export interface NvidiaProbe {
  readonly name: string
  readonly memoryMB?: number
}

/**
 * The `HardwareInfo.nvidia` slot for a found card. Usable only when the node's
 * ONNX Runtime lists the CUDA execution provider (`ort.get_available_providers()`,
 * the signal the inference pool binds on); `null` = not reported = not usable.
 */
export function describeNvidia(
  probe: NvidiaProbe,
  onnxExecutionProviders: readonly string[] | null,
): NvidiaInfo {
  const base = {
    type: 'nvidia' as const,
    name: probe.name,
    ...(probe.memoryMB === undefined ? {} : { memoryMB: probe.memoryMB }),
  }
  return onnxExecutionProviders?.includes(ONNX_CUDA_EP) === true
    ? { ...base, usable: true }
    : { ...base, usable: false, reason: 'no-cuda-execution-provider' }
}

// ---------------------------------------------------------------------------
// The three views over `availableDevices` (D1137)
//
// Which (runtime, device) pairs a host can run is answered ONCE, from its
// compute inventory and the rule table (`device-rules.ts`). Everything below
// only projects that answer: the UI catalog, the node default, dispatch.
// ---------------------------------------------------------------------------

const DEFAULT_DEVICE: Readonly<Record<RuntimeId, string>> = {
  onnx: 'cpu',
  openvino: 'auto',
  coreml: 'all',
  edgetpu: 'usb',
}

function answerFor(hw: HardwareInfo | null): AvailableDevices {
  const { inventory, installed } = hostFactsOfHardware(hw)
  return availableDevices(inventory, installed)
}

/**
 * Returns the list of supported runtime IDs for given hardware.
 * onnx is always included (universal floor); accelerators added when hw matches.
 */
export function supportedRuntimes(hw: HardwareInfo | null): readonly RuntimeId[] {
  return answerFor(hw).runtimes
}

/**
 * Returns the device options for a given runtime and hardware probe.
 */
export function runtimeDevices(id: RuntimeId, hw: HardwareInfo | null): readonly DeviceOption[] {
  const out: DeviceOption[] = []
  for (const d of answerFor(hw).devices) {
    if (d.runtime === id && d.ui !== null) out.push(d.ui)
  }
  return out
}

/**
 * Returns the default device string for a given runtime.
 * onnx → 'cpu', openvino → 'auto', coreml → 'all'
 */
export function defaultDeviceFor(id: RuntimeId): string {
  return DEFAULT_DEVICE[id]
}

/**
 * Returns the model format required for a given runtime.
 * Delegates to `formatForRuntime` from runtime-mapping.ts.
 */
export function modelFormatForRuntime(id: RuntimeId): ModelFormat {
  // `edgetpu` maps to the full-integer tflite build; the shared
  // `formatForRuntime` map is keyed by DetectionRuntime and handles the rest.
  if (id === 'edgetpu') return 'tflite'
  return formatForRuntime(id)
}

interface ScoreRuntimesResult {
  readonly scores: readonly PlatformScore[]
  readonly best: PlatformScore
}

interface DispatchEntry {
  readonly descriptor: InferenceDeviceDescriptor
  readonly reason: string
  readonly deviceMarker: PlatformScore['deviceMarker']
  readonly format: PlatformScore['format']
}

/**
 * {@link enumerateInferenceDevices} plus the operator pins the table no longer
 * offers on this host but that still open (D1137): a stored `openvino:cpu` on a
 * node that gained an iGPU keeps dispatching, and is never listed as a choice.
 */
export function enumerateInferenceDevicesWithPins(
  hw: HardwareInfo,
  pinnedKeys: readonly string[],
): readonly InferenceDeviceDescriptor[] {
  const base = enumerateInferenceDevices(hw)
  const { inventory, installed } = hostFactsOfHardware(hw)
  const extra = pinnedDevices(inventory, installed, pinnedKeys).flatMap((d) =>
    d.dispatch === null
      ? []
      : [
          {
            key: `${d.dispatch.backend}:${d.dispatch.device}`,
            backend: d.dispatch.backend,
            device: d.dispatch.device,
            format: d.dispatch.format,
            runtime: 'python' as const,
            score: d.dispatch.score,
            available: true,
          },
        ],
  )
  return [...base, ...extra].toSorted((a, b) => b.score - a.score)
}

/** Every dispatchable device, best first; equal scores keep the table's order. */
function dispatchEntries(hw: HardwareInfo): readonly DispatchEntry[] {
  const out: DispatchEntry[] = []
  for (const d of answerFor(hw).devices) {
    if (d.dispatch === null) continue
    const x = d.dispatch
    out.push({
      reason: x.reason,
      format: x.format,
      deviceMarker: x.deviceMarker,
      descriptor: {
        key: x.backend === 'cpu' ? 'cpu' : `${x.backend}:${x.device}`,
        backend: x.backend,
        device: x.device,
        format: x.format,
        runtime: 'python',
        score: x.score,
        available: true,
      },
    })
  }
  return out.toSorted((a, b) => b.descriptor.score - a.descriptor.score)
}

/**
 * The node's default: one entry per (backend, reason) of the dispatchable
 * devices, scored by the lowest device in it (an NPU rides 2 above the iGPU it
 * is paired with; the entry is the iGPU's). `best` is the first entry.
 */
export function scoreRuntimes(hw: HardwareInfo): ScoreRuntimesResult {
  const entries = new Map<string, PlatformScore>()
  for (const e of dispatchEntries(hw)) {
    const key = `${e.descriptor.backend}|${e.reason}`
    const seen = entries.get(key)
    if (seen !== undefined && seen.score <= e.descriptor.score) continue
    entries.set(key, {
      runtime: 'python',
      backend: e.descriptor.backend,
      format: e.format,
      score: e.descriptor.score,
      reason: e.reason,
      available: true,
      ...(e.deviceMarker === undefined ? {} : { deviceMarker: e.deviceMarker }),
    })
  }
  const scores = [...entries.values()].toSorted((a, b) => b.score - a.score)
  const best = scores[0]
  if (best === undefined) throw new Error('scoreRuntimes: the CPU floor is always present')
  return { scores, best }
}

/**
 * Enumerate every usable inference device on a node — one descriptor PER
 * PHYSICAL ACCELERATOR, so the orchestrator can run and balance across all of
 * them CONCURRENTLY (each device is its own pool). OpenVINO is expanded into
 * its distinct devices (NPU / iGPU / CPU) rather than one AUTO entry, and a
 * Coral is one device per usable unit (`edgetpu:usb`, `edgetpu:usb:1`,
 * `edgetpu:pci`, …). A unit present but unusable is never enumerated.
 */
export function enumerateInferenceDevices(hw: HardwareInfo): readonly InferenceDeviceDescriptor[] {
  return dispatchEntries(hw).map((e) => e.descriptor)
}
