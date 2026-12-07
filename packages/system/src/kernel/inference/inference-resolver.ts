import { describeNvidia } from '@dominevo/types/addon'
import type { IKernelInferenceEngine, KernelInferenceHardware } from '@dominevo/types'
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
): KernelInferenceHardware {
  const gpu = signals.hasAmdGpu
    ? { type: 'amd' }
    : signals.hasIntelGpu
      ? { type: 'intel' }
      : null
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
  return { gpu, npu, coral: signals.coral, ...(nvidia === null ? {} : { nvidia }) }
}

/**
 * Build the local in-process inference-hardware resolver used to populate
 * `ctx.kernel.inferenceEngine`. The exact model as `createKernelHwAccel`:
 * deterministic per host, safe to call repeatedly, always the LOCAL node.
 */
export function createKernelInferenceEngine(): IKernelInferenceEngine {
  return {
    resolveHardware: async () => mapSignalsToInferenceHardware(probePlatform()),
  }
}
