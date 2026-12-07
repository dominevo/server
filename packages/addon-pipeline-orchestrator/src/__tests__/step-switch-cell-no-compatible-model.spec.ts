import { describe, expect, it } from 'vitest'
import type { PipelineAddonSchema } from '@dominevo/types'
import { stepSwitchCell } from '../step-switch-matrix.js'

/**
 * planning#996: when no device of a node ships a build of the step's model, the
 * step is not dispatched at all (the resolver skips it) and the step-switch
 * matrix the admin pipeline page reads says WHY — a typed `skip` cell with the
 * `no-compatible-model` reason — instead of the runner failing every frame.
 */
const clip: PipelineAddonSchema = {
  id: 'clip-embedding',
  name: 'clip-embedding',
  slot: 'classifier',
  inputClasses: ['person'],
  outputClasses: ['embedding'],
  childSlots: [],
  models: [
    {
      id: 'siglip2-b16-224',
      name: 'siglip2-b16-224',
      formats: {
        openvino: { downloaded: false, sizeMB: 1 },
        coreml: { downloaded: false, sizeMB: 1 },
      },
    },
  ],
  defaultModelId: 'siglip2-b16-224',
  defaultConfidence: 0,
}

const slot = (deviceKey: string, format: string) => ({
  deviceKey,
  format,
  disabledSteps: new Set<string>(),
})

const input = (roster: ReturnType<typeof slot>[]) => ({
  addon: clip,
  clusterMode: undefined,
  camerasEnabling: 1,
  nodeEnabled: undefined,
  elected: slot('cpu', 'onnx'),
  roster,
})

describe('the step-switch cell of a step no device can run', () => {
  it('onnx-only node: skip, reason no-compatible-model', () => {
    expect(stepSwitchCell(input([]))).toEqual({ kind: 'skip', reason: 'no-compatible-model' })
  })

  it('an openvino:cpu device on the node: the step jumps there instead', () => {
    expect(stepSwitchCell(input([slot('openvino:cpu', 'openvino')]))).toEqual({
      kind: 'jump',
      toDeviceKey: 'openvino:cpu',
    })
  })
})
