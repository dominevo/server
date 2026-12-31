import { describe, expect, it } from 'vitest'
import { disabledDeviceSteps } from '../mcp/inference-device-step.js'

describe('disabledDeviceSteps', () => {
  it('names the step for a node whose only available devices are disabled', () => {
    const steps = disabledDeviceSteps([
      {
        nodeId: 'hub',
        devices: [
          { deviceKey: 'cpu', available: true, enabled: false },
          { deviceKey: 'openvino:cpu', available: true, enabled: false },
        ],
      },
    ])
    expect(steps).toHaveLength(1)
    expect(steps[0]).toContain(
      'configure_node_detection with { nodeId: "hub", devices: { "cpu": true } }',
    )
    expect(steps[0]).not.toContain('setAgentInferenceDevices')
  })

  it('says nothing for a node with an enabled available device or none available', () => {
    expect(
      disabledDeviceSteps([
        {
          nodeId: 'a',
          devices: [{ deviceKey: 'cpu', available: true, enabled: true }],
        },
        {
          nodeId: 'b',
          devices: [{ deviceKey: 'cpu', available: false, enabled: false }],
        },
      ]),
    ).toEqual([])
  })
})
