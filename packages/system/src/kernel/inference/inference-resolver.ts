import { describeNvidia } from '@dominevo/types/addon'
import type {
  AcceleratorCompute,
  IKernelInferenceEngine,
  KernelInferenceHardware,
} from '@dominevo/types'
import {
  publishedAcceleratorFactsPath,
  readPublishedAcceleratorFacts,
} from './accelerator-facts-file.js'
import { type PlatformSignals, probePlatform } from '../hwaccel/hwaccel-resolver.js'

/**
 * Map the shared platform GPU-vendor probe into the inference `gpu`/`npu` types
 * the runtime scorer understands. NVIDIA gets its OWN slot (like the Coral),
 * never `gpu`: it is `cuda` only when usable (the CUDA EP is listed), and an
 * idle NVIDIA card can never hide the iGPU OpenVINO runs on. AMD iGPU → WebGPU/OV-CPU;
 * Intel iGPU → openvino; Apple Silicon
 * → CoreML/ANE; Intel NPU ("AI Boost") → intel-npu. The NPU only bumps the
 * score, never changes the openvino winner, but surfacing it lets the TS
 * hint/UI reflect the accelerator the python pool actually compiles onto
 * (NPU>GPU>CPU). PURE — unit-tested.
 *
 * A render node with an UNKNOWN vendor is no GPU the engines know: it is never
 * mapped to Intel (that would offer `openvino:gpu`/`npu` that do not exist on
 * the host — an NVIDIA-only box has a render node too). Only a vendor id the
 * probe recognised makes a `gpu`.
 */
export function mapSignalsToInferenceHardware(
  signals: PlatformSignals,
  onnxExecutionProviders: readonly string[] | null = null,
  accelerators: readonly AcceleratorCompute[] | null = null,
): KernelInferenceHardware {
  const gpu = signals.hasAmdGpu ? { type: 'amd' } : signals.hasIntelGpu ? { type: 'intel' } : null
  // The ONNX Runtime provider list is not reported yet (planning#605), so a
  // found NVIDIA card is present-not-usable until it is.
  const nvidia = signals.hasNvidiaGpu
    ? describeNvidia({ name: 'NVIDIA GPU' }, onnxExecutionProviders)
    : null
  const npu =
    signals.platform === 'darwin' && signals.arch === 'arm64'
      ? { type: 'apple-ane' }
      : signals.hasIntelNpu
        ? { type: 'intel-npu' }
        : null
  // Coral Edge TPU (USB and/or PCIe) — passed through WHOLE so the
  // detection-pipeline enumerates one device per usable unit and a
  // present-but-unusable Coral keeps its reason (independent of gpu/npu).
  // A host with both an AMD and an Intel GPU keeps both (`gpu` is the first).
  const gpus = [
    ...(signals.hasAmdGpu ? [{ type: 'amd' }] : []),
    ...(signals.hasIntelGpu ? [{ type: 'intel' }] : []),
  ]
  return {
    gpu,
    npu,
    coral: signals.coral,
    ...(gpus.length > 1 ? { gpus } : {}),
    ...(nvidia === null ? {} : { nvidia }),
    ...(accelerators === null ? {} : { accelerators }),
  }
}

/**
 * Build the local in-process inference-hardware resolver used to populate
 * `ctx.kernel.inferenceEngine`. The exact model as `createKernelHwAccel`:
 * deterministic per host, safe to call repeatedly, always the LOCAL node.
 */
export function createKernelInferenceEngine(
  readFacts: () => readonly AcceleratorCompute[] | null = () =>
    readPublishedAcceleratorFacts(publishedAcceleratorFactsPath()),
): IKernelInferenceEngine {
  return {
    // The accelerator facts (the WebGPU adapter among them) ride with the
    // signals, so the node default reads what platform-probe serves (D1137).
    resolveHardware: async () => mapSignalsToInferenceHardware(probePlatform(), null, readFacts()),
  }
}
