/**
 * detail-api — the device detail's hub reads and writes: the cap methods the web device page calls,
 * one hook each. A read that only some devices have (camera metrics, a power switch, a web interface)
 * takes `enabled`, so it is never asked of a device it cannot concern.
 */
import { useCapMutation, type KitMutationResult } from '@dominevo/viewer-kit'
import { useAdminRead, type AdminRead } from '../../shared/admin-read.js'
import { parseIntegrations, type IntegrationRow } from '../../integrations/integrations-schemas.js'
import { parseLogPage, type LogPage } from '../../system/system-schemas.js'
import type { DeviceInput } from '../devices-api.js'
import { parseDeviceAggregate, type DeviceAggregate } from './device-config-model.js'
import type { DeviceLogQueryInput } from './device-logs-model.js'
import {
  parseAdminLink,
  parseAudioLevel,
  parseCameraMetrics,
  parseDeviceBindings,
  parseDeviceRecord,
  parseIdentityLinks,
  parseMutedDeviceIds,
  parseOwnerUsers,
  parsePipelineAssignment,
  parsePowerStatus,
  parseStateSnapshot,
  parseStreamStats,
  type AdminLink,
  type AudioLevel,
  type CameraMetrics,
  type DeviceBinding,
  type DeviceRecord,
  type IdentityLinksAnswer,
  type OwnerUser,
  type PipelineAssignment,
  type PowerStatus,
  type StateSnapshot,
  type StreamStats,
} from './detail-schemas.js'

const NO_INPUT = {}
/** The live figures of a camera (detection, audio) are asked again this often, as on the web page. */
export const LIVE_STATS_INTERVAL_MS = 3_000
/** The stream network figures are asked again this often, as on the web page. */
export const NETWORK_STATS_INTERVAL_MS = 5_000
export const DEVICE_LOG_INTERVAL_MS = 5_000
const STATE_INTERVAL_MS = 5_000
const POWER_STATUS_INTERVAL_MS = 10_000
const SLOW_READ_DEADLINE_MS = 20_000
const DIRECTORY_STALE_MS = 60_000

export function useDeviceRecord(deviceId: number): AdminRead<DeviceRecord> {
  return useAdminRead('deviceManager', 'getDevice', { deviceId }, parseDeviceRecord)
}

export function useDeviceBindings(deviceId: number): AdminRead<readonly DeviceBinding[]> {
  return useAdminRead('deviceManager', 'getBindings', { deviceId }, parseDeviceBindings)
}

export function useIdentityLinks(
  deviceId: number,
  enabled: boolean,
): AdminRead<IdentityLinksAnswer> {
  return useAdminRead('deviceManager', 'listIdentityLinks', { deviceId }, parseIdentityLinks, {
    enabled,
  })
}

export function useIntegrationRows(): AdminRead<readonly IntegrationRow[]> {
  return useAdminRead('integrations', 'list', undefined, parseIntegrations, {
    staleTimeMs: DIRECTORY_STALE_MS,
  })
}

export function useOwnerUsers(enabled: boolean): AdminRead<readonly OwnerUser[]> {
  return useAdminRead('userManagement', 'listUsers', undefined, parseOwnerUsers, {
    enabled,
    staleTimeMs: DIRECTORY_STALE_MS,
  })
}

export function useStateSnapshot(deviceId: number, live: boolean): AdminRead<StateSnapshot> {
  return useAdminRead('deviceState', 'getSnapshot', { deviceId }, parseStateSnapshot, {
    ...(live ? { refetchIntervalMs: STATE_INTERVAL_MS } : {}),
  })
}

/** Every provider's settings of the device as one form, and the form of what it reports. */
export function useDeviceAggregate(deviceId: number): AdminRead<DeviceAggregate> {
  return useAdminRead('deviceManager', 'getDeviceAggregate', { deviceId }, parseDeviceAggregate, {
    deadlineMs: SLOW_READ_DEADLINE_MS,
  })
}

export function useMutedDeviceIds(): AdminRead<readonly number[]> {
  return useAdminRead('notificationRules', 'listDeviceMutes', NO_INPUT, parseMutedDeviceIds)
}

export interface DeviceMuteInput extends DeviceInput {
  readonly muted: boolean
}
export function useSetDeviceMuted(): KitMutationResult<unknown, DeviceMuteInput> {
  return useCapMutation<DeviceMuteInput, unknown>('notificationRules', 'setDeviceMuted')
}

export function usePipelineAssignment(
  deviceId: number,
  enabled: boolean,
): AdminRead<PipelineAssignment> {
  return useAdminRead(
    'pipelineOrchestrator',
    'getPipelineAssignment',
    { deviceId },
    parsePipelineAssignment,
    { enabled },
  )
}

export interface CameraMetricsInput extends DeviceInput {
  readonly nodeId?: string
}
export function useCameraMetrics(
  input: CameraMetricsInput,
  enabled: boolean,
): AdminRead<CameraMetrics> {
  return useAdminRead('pipelineRunner', 'getCameraMetrics', input, parseCameraMetrics, {
    enabled,
    refetchIntervalMs: LIVE_STATS_INTERVAL_MS,
  })
}

export function useAudioLevel(deviceId: number, enabled: boolean): AdminRead<AudioLevel> {
  return useAdminRead('audioMetrics', 'getCurrentSnapshot', { deviceId }, parseAudioLevel, {
    enabled,
    refetchIntervalMs: LIVE_STATS_INTERVAL_MS,
  })
}

export function useStreamStats(
  deviceId: number,
  enabled: boolean,
): AdminRead<readonly StreamStats[]> {
  return useAdminRead('networkQuality', 'getDeviceStats', { deviceId }, parseStreamStats, {
    enabled,
    refetchIntervalMs: NETWORK_STATS_INTERVAL_MS,
  })
}

export function usePowerStatus(deviceId: number): AdminRead<PowerStatus> {
  return useAdminRead('powerSource', 'getStatus', { deviceId }, parsePowerStatus, {
    refetchIntervalMs: POWER_STATUS_INTERVAL_MS,
  })
}

export type PowerCommand = 'powerOn' | 'powerOff' | 'forceRestart'
export function usePowerCommand(command: PowerCommand): KitMutationResult<unknown, DeviceInput> {
  return useCapMutation<DeviceInput, unknown>('powerSource', command)
}

export function useRebootDevice(): KitMutationResult<unknown, DeviceInput> {
  return useCapMutation<DeviceInput, unknown>('reboot', 'reboot')
}

export interface ResyncInput {
  readonly camDeviceId: number
}
export function useResyncDevice(): KitMutationResult<unknown, ResyncInput> {
  return useCapMutation<ResyncInput, unknown>('deviceManager', 'adoptionResync')
}

export function useAdminLink(deviceId: number, enabled: boolean): AdminRead<AdminLink> {
  return useAdminRead('deviceAdminLink', 'getAdminLink', { deviceId }, parseAdminLink, { enabled })
}

/** The device's own lines of the hub log; `live` asks again on an interval. */
export function useDeviceLogPage(input: DeviceLogQueryInput, live: boolean): AdminRead<LogPage> {
  return useAdminRead('logs', 'query', input, parseLogPage, {
    deadlineMs: SLOW_READ_DEADLINE_MS,
    ...(live ? { refetchIntervalMs: DEVICE_LOG_INTERVAL_MS } : {}),
  })
}
