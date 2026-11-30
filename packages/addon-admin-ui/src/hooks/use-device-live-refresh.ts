/**
 * Live refresh of the per-device queries of the device pages, over the shared
 * `useEventInvalidation`, scoped to the device shown.
 *
 * A query drops its poll only when EVERY change of its answer has an emitter.
 * That is true of the device record; the others keep the poll they had and
 * use the events to be faster than it:
 *
 * - `getDeviceAggregate` composes what every provider contributes, and a
 *   device's streams change with no event (`device.streams-registered` is
 *   declared and never emitted);
 * - `getPipelineAssignment` can be dropped silently (failover cleanup, session
 *   teardown emit nothing).
 */
import { LIVE_REFRESH_SAFETY_NET_MS, useEventInvalidation } from '@dominevo/ui-library'
import { EventCategory } from '@dominevo/types'

/**
 * Everything that changes `getDevice`, each with its emitter in the device
 * manager: name / location / meta, the persisted config (the addon-owned keys
 * included), enabled, bindings and the features derived from them, removal —
 * and `device.state-changed`, which carries the `device-status` slice the
 * record's `online` is read from. `device.online` / `device.offline` are added
 * by the providers that emit them.
 */
export const DEVICE_RECORD_EVENTS: readonly EventCategory[] = [
  EventCategory.DeviceRegistered,
  EventCategory.DeviceUnregistered,
  EventCategory.DeviceMetaChanged,
  EventCategory.DeviceSettingsUpdated,
  EventCategory.DeviceEnabled,
  EventCategory.DeviceDisabled,
  EventCategory.DeviceBindingsChanged,
  EventCategory.DeviceStateChanged,
  EventCategory.DeviceReady,
  EventCategory.DeviceOnline,
  EventCategory.DeviceOffline,
]

/** A camera's place in the detection pipeline, when the change is announced. */
export const CAMERA_ASSIGNMENT_EVENTS: readonly EventCategory[] = [
  EventCategory.PipelineCameraAssigned,
  EventCategory.PipelineCameraUnassigned,
  EventCategory.PipelineCameraUpdated,
]

/**
 * What refreshes the live aggregate of a device ahead of its poll: its record
 * and state, its pipeline assignment, a capability rebound to another
 * provider, and this device's own ~1 Hz pipeline and broker telemetry.
 */
export const DEVICE_AGGREGATE_EVENTS: readonly EventCategory[] = [
  ...DEVICE_RECORD_EVENTS,
  ...CAMERA_ASSIGNMENT_EVENTS,
  EventCategory.CapabilityBindingChanged,
  EventCategory.PipelineCameraMetricsSnapshot,
  EventCategory.StreamBrokerMetricsSnapshot,
]

const GET_DEVICE = ['deviceManager', 'getDevice']
const GET_DEVICE_AGGREGATE = ['deviceManager', 'getDeviceAggregate']
const GET_PIPELINE_ASSIGNMENT = ['pipelineOrchestrator', 'getPipelineAssignment']

export interface DeviceLiveRefreshOptions {
  /** False for a device id that is not one yet, or a query that is off. */
  readonly enabled?: boolean
}

/**
 * Keeps `deviceManager.getDevice({ deviceId })` fresh with no poll: its events
 * within a second, and the safety net for one that was dropped.
 */
export function useDeviceRecordLiveRefresh(
  deviceId: number,
  options?: DeviceLiveRefreshOptions,
): void {
  useEventInvalidation(GET_DEVICE, DEVICE_RECORD_EVENTS, {
    deviceId,
    input: { deviceId },
    initial: false,
    safetyNetMs: LIVE_REFRESH_SAFETY_NET_MS,
    enabled: options?.enabled,
  })
}

/**
 * Refetches `deviceManager.getDeviceAggregate({ deviceId })` within a second
 * of an event about THIS device. The caller keeps its poll: no safety net.
 */
export function useDeviceAggregateLiveRefresh(
  deviceId: number,
  options?: DeviceLiveRefreshOptions,
): void {
  useEventInvalidation(GET_DEVICE_AGGREGATE, DEVICE_AGGREGATE_EVENTS, {
    deviceId,
    input: { deviceId },
    initial: false,
    enabled: options?.enabled,
  })
}

/**
 * Refetches `pipelineOrchestrator.getPipelineAssignment({ deviceId })` at once
 * on an announced change. The caller keeps its poll: no safety net.
 */
export function useCameraAssignmentLiveRefresh(
  deviceId: number,
  options?: DeviceLiveRefreshOptions,
): void {
  useEventInvalidation(GET_PIPELINE_ASSIGNMENT, CAMERA_ASSIGNMENT_EVENTS, {
    deviceId,
    input: { deviceId },
    initial: false,
    enabled: options?.enabled,
  })
}
