/**
 * The ONE manual step a node needs when its inference devices exist but every
 * one is disabled (planning#1031). Benchmark, Auto tune and the setup tools
 * all say it the same way, so an operator is never left with "changes nothing".
 *
 * `setAgentInferenceDevices` is operator-only here: the MCP names the call, it
 * does not make it.
 */
export interface DeviceStepFacts {
  readonly deviceKey: string
  readonly available: boolean
  readonly enabled: boolean
}

export interface NodeDeviceStepFacts {
  readonly nodeId: string
  readonly devices: readonly DeviceStepFacts[]
}

/** The step to enable `deviceKey` on `nodeId`: the exact call and the UI place. */
export function enableDeviceStep(nodeId: string, deviceKey: string): string {
  return `enable ${deviceKey} on node ${nodeId}: switch it on in the node's inference devices in the admin UI, or an operator calls pipelineOrchestrator.setAgentInferenceDevices with { agentNodeId: "${nodeId}", inferenceDevices: { "${deviceKey}": { enabled: true } } } (the map is written wholesale: keep the node's other entries)`
}

/**
 * One step per node that has an available device and none enabled. A node with
 * an enabled device, or with no available device at all, yields nothing.
 */
export function disabledDeviceSteps(nodes: readonly NodeDeviceStepFacts[]): readonly string[] {
  const steps: string[] = []
  for (const node of nodes) {
    if (node.devices.some((d) => d.enabled && d.available)) continue
    const candidate = node.devices.find((d) => d.available && !d.enabled)
    if (candidate !== undefined) steps.push(enableDeviceStep(node.nodeId, candidate.deviceKey))
  }
  return steps
}
