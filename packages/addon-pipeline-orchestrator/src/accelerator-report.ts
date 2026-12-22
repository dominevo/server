/**
 * `getAcceleratorReport` (the `ops_accelerators` tool): per node, the inference devices it has,
 * the Auto-tune hardware class it maps to, and whether `DETECTOR_PERF` holds a row for that class
 * and accelerator (`benchmarkRowFor`, shared through `@dominevo/types`).
 *
 * The node list is the hub's cheap registry (never the topology walk). A node that is offline, or
 * whose hardware or devices could not be read, is unknown with a fixed reason code, never "no
 * accelerator" (D315, D393); the original text goes to the hub log through `logFailure`.
 */
import {
  ACCELERATOR_REPORT_NODE_LIMIT,
  acceleratorKindOf,
  benchmarkRowFor,
  classifyInferenceHardware,
  failureCodeOf,
  type AcceleratorDevice,
  type AcceleratorReport,
  type HardwareClassId,
  type HardwareInfo,
  type NodeAccelerators,
  type NodeInferenceDevices,
  type ReadFailureCode,
} from '@dominevo/types'

export interface AcceleratorReportPorts {
  readonly listNodes: () => Promise<readonly { readonly id: string; readonly isOnline: boolean }[]>
  readonly readHardware: (nodeId: string) => Promise<HardwareInfo>
  readonly readDevices: (nodeId: string) => Promise<NodeInferenceDevices>
  readonly logFailure: (part: string, nodeId: string | null, error: unknown) => void
}

type Reading<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: ReadFailureCode }

async function attempt<T>(
  ports: AcceleratorReportPorts,
  part: string,
  nodeId: string | null,
  read: () => Promise<T>,
): Promise<Reading<T>> {
  try {
    return { ok: true, value: await read() }
  } catch (error) {
    ports.logFailure(part, nodeId, error)
    return {
      ok: false,
      code: failureCodeOf(error instanceof Error ? error.message : String(error)),
    }
  }
}

async function nodeAccelerators(
  ports: AcceleratorReportPorts,
  node: { readonly id: string; readonly isOnline: boolean },
): Promise<NodeAccelerators> {
  if (!node.isOnline) {
    return {
      nodeId: node.id,
      online: false,
      hardwareClass: null,
      cpuModel: null,
      devices: null,
      unavailable: { node: 'offline' },
    }
  }
  const [hardwareRead, devicesRead] = await Promise.all([
    attempt(ports, 'hardware', node.id, () => ports.readHardware(node.id)),
    attempt(ports, 'devices', node.id, () => ports.readDevices(node.id)),
  ])
  const unavailable: NodeAccelerators['unavailable'] = {}
  const hardware: HardwareInfo | null = hardwareRead.ok ? hardwareRead.value : null
  const hardwareClass: HardwareClassId | null =
    hardware === null ? null : classifyInferenceHardware(hardware).hardwareClass
  if (!hardwareRead.ok) unavailable['hardware'] = hardwareRead.code

  let devices: AcceleratorDevice[] | null = null
  if (!devicesRead.ok) unavailable['devices'] = devicesRead.code
  else if (!devicesRead.value.reachable) {
    // The node did not answer its device probe: the device list is unknown, not empty.
    unavailable['devices'] = 'unavailable'
  } else {
    devices = devicesRead.value.devices.map((d): AcceleratorDevice => {
      const kind = hardware === null ? null : acceleratorKindOf(d.key, hardware)
      return {
        key: d.key,
        backend: d.backend,
        device: d.device,
        available: d.available,
        presence: d.presence ?? null,
        enabled: d.enabled,
        exclusion: d.exclusion,
        defaultModelId: d.defaultModelId,
        acceleratorKind: kind,
        benchmark: hardwareClass === null ? null : benchmarkRowFor(hardwareClass, kind),
      }
    })
  }
  return finish(node.id, hardwareClass, hardware?.cpuModel ?? null, devices, unavailable)
}

function finish(
  nodeId: string,
  hardwareClass: HardwareClassId | null,
  cpuModel: string | null,
  devices: AcceleratorDevice[] | null,
  unavailable: NodeAccelerators['unavailable'],
): NodeAccelerators {
  return { nodeId, online: true, hardwareClass, cpuModel, devices, unavailable }
}

export async function readAcceleratorReport(
  ports: AcceleratorReportPorts,
): Promise<AcceleratorReport> {
  const list = await attempt(ports, 'nodes', null, () => ports.listNodes())
  if (!list.ok) {
    return { nodes: null, nodesTruncated: 0, unavailable: { nodes: list.code } }
  }
  const items = list.value.slice(0, ACCELERATOR_REPORT_NODE_LIMIT)
  const nodes = await Promise.all(items.map((n) => nodeAccelerators(ports, n)))
  return {
    nodes,
    nodesTruncated: list.value.length - items.length,
    unavailable: {},
  }
}
