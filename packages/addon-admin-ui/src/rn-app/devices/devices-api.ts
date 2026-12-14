/**
 * devices-api — the Devices section's hub reads and writes, each a cap method that already exists.
 * The list is `deviceManager.listAll` in its slim projection (no per-device config read). Which node
 * serves a device comes from the bindings, a second and heavier read: the list draws without waiting
 * for it, and the node column and filter appear when it answers.
 */
import { useCapMutation, type KitMutationResult } from '@dominevo/viewer-kit'
import { useAdminRead, type AdminRead } from '../shared/admin-read.js'
import {
  parseCameraSwitches,
  parseDeviceNodes,
  parseDevices,
  parseLinkedDevices,
  parseNodeNames,
  type CameraSwitch,
  type DeviceNodes,
  type DeviceRow,
  type LinkedDevice,
  type NodeNames,
} from './devices-schemas.js'

const NO_INPUT = {}
const SLIM_LIST = { projection: 'slim' }
const LIST_REFRESH_MS = 30_000
const BINDINGS_DEADLINE_MS = 30_000
const BINDINGS_STALE_MS = 60_000
const DIRECTORY_STALE_MS = 30_000

export interface DevicesData {
  readonly devices: AdminRead<readonly DeviceRow[]>
  readonly nodes: AdminRead<DeviceNodes>
  readonly nodeNames: AdminRead<NodeNames>
  readonly reloadAll: () => void
}

export function useDevicesData(): DevicesData {
  const devices = useAdminRead('deviceManager', 'listAll', SLIM_LIST, parseDevices, {
    refetchIntervalMs: LIST_REFRESH_MS,
  })
  const nodes = useAdminRead('deviceManager', 'getAllBindings', NO_INPUT, parseDeviceNodes, {
    deadlineMs: BINDINGS_DEADLINE_MS,
    staleTimeMs: BINDINGS_STALE_MS,
  })
  const nodeNames = useAdminRead('nodes', 'directory', undefined, parseNodeNames, {
    staleTimeMs: DIRECTORY_STALE_MS,
  })
  const reloadAll = (): void => {
    devices.reload()
    nodes.reload()
    nodeNames.reload()
  }
  return { devices, nodes, nodeNames, reloadAll }
}

export interface DeviceInput {
  readonly deviceId: number
}

/** The devices the operator linked to this one. */
export function useLinkedDevices(deviceId: number): AdminRead<readonly LinkedDevice[]> {
  return useAdminRead('deviceManager', 'getLinkedDevices', { deviceId }, parseLinkedDevices)
}

/** A camera's function switches; not asked for a device that is not a camera. */
export function useCameraSwitches(
  deviceId: number,
  enabled: boolean,
): AdminRead<readonly CameraSwitch[]> {
  return useAdminRead(
    'pipelineOrchestrator',
    'getCameraSwitches',
    { deviceId },
    parseCameraSwitches,
    { enabled },
  )
}

export interface CameraSwitchInput extends DeviceInput {
  readonly switchId: string
  readonly enabled: boolean
}

/** Writes the authority that owns the function; the hub answers with the whole recomposed group. */
export function useSetCameraSwitch(): KitMutationResult<unknown, CameraSwitchInput> {
  return useCapMutation<CameraSwitchInput, unknown>('pipelineOrchestrator', 'setCameraSwitch')
}

export function useEnableDevice(): KitMutationResult<unknown, DeviceInput> {
  return useCapMutation<DeviceInput, unknown>('deviceManager', 'enable')
}

export function useDisableDevice(): KitMutationResult<unknown, DeviceInput> {
  return useCapMutation<DeviceInput, unknown>('deviceManager', 'disable')
}

/** Answers once the hub's removal cascade has finished. */
export function useRemoveDevice(): KitMutationResult<unknown, DeviceInput> {
  return useCapMutation<DeviceInput, unknown>('deviceManager', 'remove')
}
