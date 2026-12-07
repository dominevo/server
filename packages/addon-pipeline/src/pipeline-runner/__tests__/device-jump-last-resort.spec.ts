/**
 * planning#996 — siglip2's fp32 onnx is a LAST-RESORT build: a node that has an
 * openvino/coreml path for it keeps jumping there (one index, one build per node);
 * only a node with no such path runs the onnx build. REAL catalog.
 */
import { describe, expect, it } from 'vitest'
import type { ModelFormat, PipelineStepInputOutput, RunnerInferenceDevice } from '@dominevo/types'
import { placeDetailStep, resolveStepDevice } from '../device-jump.js'
import { getStepDefinition } from '../../detection-pipeline/registry/step-definitions.js'

const EDGETPU = 'edgetpu:usb'
const GPU = 'openvino:gpu'

const clip: PipelineStepInputOutput = {
  addonId: 'clip-embedding',
  enabled: true,
  modelId: 'siglip2-b16-224',
}

const entry = (deviceKey: string): RunnerInferenceDevice => ({
  deviceKey,
  weight: 1,
  maxSessions: null,
  steps: {},
})

function place(effectiveDeviceKey: string, others: readonly string[]) {
  return placeDetailStep({
    step: clip,
    effectiveDeviceKey,
    roster: [effectiveDeviceKey, ...others].map(entry),
    attachedByKey: new Map(),
    getStepDef: getStepDefinition,
  })
}

describe('placeDetailStep — a last-resort onnx build (siglip2)', () => {
  it('elected onnx cpu with an openvino:cpu device on the node jumps to openvino:cpu', () => {
    expect(place('cpu', ['openvino:cpu']).decision).toEqual({
      kind: 'jumped',
      deviceKey: 'openvino:cpu',
      reason: 'auto',
    })
  })

  it('elected onnx:webgpu with a coreml device jumps to coreml', () => {
    expect(place('onnx:webgpu', ['coreml:ane']).decision).toEqual({
      kind: 'jumped',
      deviceKey: 'coreml:ane',
      reason: 'auto',
    })
  })

  it('cuda, or CPU + Coral (no openvino/coreml path), runs the onnx build with no jump', () => {
    expect(place('cuda:gpu', [EDGETPU]).decision).toEqual({
      kind: 'no-jump',
      deviceKey: 'cuda:gpu',
    })
    expect(place('cpu', [EDGETPU]).decision).toEqual({ kind: 'no-jump', deviceKey: 'cpu' })
  })

  it('an openvino-elected node keeps it (an ordinary build)', () => {
    expect(place(GPU, ['cpu']).decision).toEqual({ kind: 'no-jump', deviceKey: GPU })
  })
})

describe('resolveStepDevice — the last-resort device loses to an ordinary one, wins alone', () => {
  const base = {
    canRun: (f: ModelFormat) => f === 'onnx' || f === 'openvino',
    isLastResort: (f: ModelFormat) => f === 'onnx',
  }
  const dev = (deviceKey: string) => ({ deviceKey, weight: 1, maxSessions: null, attachedCameras: 0 })

  it('with an ordinary candidate', () => {
    expect(
      resolveStepDevice({
        effectiveDeviceKey: 'cpu',
        devices: [dev('cpu'), dev('openvino:cpu')],
        ...base,
      }),
    ).toEqual({ kind: 'jumped', deviceKey: 'openvino:cpu', reason: 'auto' })
  })

  it('alone', () => {
    expect(resolveStepDevice({ effectiveDeviceKey: 'cpu', devices: [dev('cpu')], ...base })).toEqual({
      kind: 'no-jump',
      deviceKey: 'cpu',
    })
  })
})
