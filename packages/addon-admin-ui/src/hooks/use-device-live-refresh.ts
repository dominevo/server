/**
 * Live refresh of the per-device queries of the device pages, over the shared
 * `useEventInvalidation`, scoped to the device shown.
 *
 * A query drops its poll only when EVERY change of its answer has an emitter:
 *
 * - `getDevice`: each of its categories has an emitter in the device manager;
 * - `getPipelineAssignment`: every write goes through the placement ledger,
 *   which announces an assignment, an update and (since the silent drops were
 *   closed) every unassignment;
 * - `getCameraMetrics`: the runner emits a snapshot on change and on a
 *   heartbeat, and the ways it goes silent are announced: an unassignment, a
 *   runner or its node going away.
 *
 * `getDeviceAggregate` keeps its poll: it composes what every provider
 * contributes (recorder, audio, motion, snapshot, exports), and none of those
 * announces a change of its live numbers. The events only make it faster.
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
  EventCategory.DeviceStreamsRegistered,
  EventCategory.PipelineCameraMetricsSnapshot,
  EventCategory.StreamBrokerMetricsSnapshot,
]

/**
 * What changes `pipelineRunner.getCameraMetrics`: the runner's own snapshot
 * (on change, and every 30 s while nothing changes), the camera leaving its
 * runner, and the runner or its node dying (a terminal crash, a stop, a
 * crash that is respawned, an agent going offline).
 */
export const CAMERA_METRICS_EVENTS: readonly EventCategory[] = [
  EventCategory.PipelineCameraMetricsSnapshot,
  ...CAMERA_ASSIGNMENT_EVENTS,
  EventCategory.AddonRunnerFailed,
  EventCategory.AddonCrashed,
  EventCategory.AddonStopped,
  EventCategory.ProcessCrashed,
  EventCategory.WorkerOffline,
]

/** The header numbers were polled every 3 s; a burst of ticks collapses into one refetch per window. */
export const CAMERA_METRICS_WINDOW_MS = 3_000

const GET_DEVICE = ['deviceManager', 'getDevice']
const GET_DEVICE_AGGREGATE = ['deviceManager', 'getDeviceAggregate']
const GET_PIPELINE_ASSIGNMENT = ['pipelineOrchestrator', 'getPipelineAssignment']
const GET_CAMERA_METRICS = ['pipelineRunner', 'getCameraMetrics']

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
 * Keeps `pipelineOrchestrator.getPipelineAssignment({ deviceId })` fresh with
 * no poll: an announced change at once, and the safety net for a dropped one.
 */
export function useCameraAssignmentLiveRefresh(
  deviceId: number,
  options?: DeviceLiveRefreshOptions,
): void {
  useEventInvalidation(GET_PIPELINE_ASSIGNMENT, CAMERA_ASSIGNMENT_EVENTS, {
    deviceId,
    input: { deviceId },
    initial: false,
    safetyNetMs: LIVE_REFRESH_SAFETY_NET_MS,
    enabled: options?.enabled,
  })
}

/**
 * Keeps `pipelineRunner.getCameraMetrics({ deviceId })` fresh with no poll,
 * off {@link CAMERA_METRICS_EVENTS}, and the safety net for a dropped one.
 */
export function useCameraMetricsLiveRefresh(
  deviceId: number,
  options?: DeviceLiveRefreshOptions,
): void {
  useEventInvalidation(GET_CAMERA_METRICS, CAMERA_METRICS_EVENTS, {
    deviceId,
    input: { deviceId },
    initial: false,
    debounceMs: CAMERA_METRICS_WINDOW_MS,
    safetyNetMs: LIVE_REFRESH_SAFETY_NET_MS,
    enabled: options?.enabled,
  })
}
