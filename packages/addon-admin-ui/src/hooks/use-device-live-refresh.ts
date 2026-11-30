/**
 * Live refresh of the per-device queries the device pages used to poll
 * (`getDevice` 5 s, `getDeviceAggregate` 2.5 s / 5 s, the camera's pipeline
 * assignment 10 s and metrics 3 s).
 *
 * Each binding names the events that can change its query, scoped to the
 * device, over the shared `useEventInvalidation`. An event may be dropped, so
 * every binding keeps the slow safety net; none of them fetches for a hidden
 * document.
 *
 * What has NO event stays out of here on purpose: an addon's own per-device
 * settings (`device.settings-updated` covers only the device's persisted
 * config) are caught by the safety net and by the page's own save.
 */
import { LIVE_REFRESH_SAFETY_NET_MS, useEventInvalidation } from '@dominevo/ui-library'
import { EventCategory } from '@dominevo/types'

/** The device record: identity, meta, enabled / online, bindings, features. */
export const DEVICE_RECORD_EVENTS: readonly EventCategory[] = [
  EventCategory.DeviceUpdated,
  EventCategory.DeviceMetaChanged,
  EventCategory.DeviceSettingsUpdated,
  EventCategory.DeviceEnabled,
  EventCategory.DeviceDisabled,
  EventCategory.DeviceOnline,
  EventCategory.DeviceOffline,
  EventCategory.DeviceBindingsChanged,
  EventCategory.DeviceReady,
  EventCategory.DeviceUnregistered,
]

/** A camera's place in the detection pipeline. */
export const CAMERA_ASSIGNMENT_EVENTS: readonly EventCategory[] = [
  EventCategory.PipelineCameraAssigned,
  EventCategory.PipelineCameraUnassigned,
  EventCategory.PipelineCameraUpdated,
]

/**
 * What changes the settings + live aggregate of a device: its record, its
 * runtime state, who provides its capabilities, its streams, its pipeline
 * assignment.
 */
export const DEVICE_AGGREGATE_CHANGE_EVENTS: readonly EventCategory[] = [
  ...DEVICE_RECORD_EVENTS,
  ...CAMERA_ASSIGNMENT_EVENTS,
  EventCategory.DeviceStateChanged,
  EventCategory.DeviceStreamsRegistered,
  EventCategory.CapabilityBindingChanged,
]

/**
 * The ~1 Hz telemetry ticks behind the aggregate's live numbers (detection
 * phase and fps, broker stats). They never stop while a camera streams, so
 * they get the long window below instead of the change events' short one.
 */
export const DEVICE_AGGREGATE_TICK_EVENTS: readonly EventCategory[] = [
  EventCategory.PipelineCameraMetricsSnapshot,
  EventCategory.StreamBrokerMetricsSnapshot,
]

/** One refetch per window while telemetry ticks — the cadence the poll had. */
export const DEVICE_TICK_WINDOW_MS = 5_000
/** The header's detection numbers kept a 3 s poll; the tick window matches it. */
export const CAMERA_METRICS_WINDOW_MS = 3_000

const GET_DEVICE = ['deviceManager', 'getDevice']
const GET_DEVICE_AGGREGATE = ['deviceManager', 'getDeviceAggregate']
const GET_PIPELINE_ASSIGNMENT = ['pipelineOrchestrator', 'getPipelineAssignment']
const GET_CAMERA_METRICS = ['pipelineRunner', 'getCameraMetrics']

export interface DeviceLiveRefreshOptions {
  /** False for a device id that is not one yet, or a query that is off. */
  readonly enabled?: boolean
}

export interface DeviceAggregateLiveRefreshOptions extends DeviceLiveRefreshOptions {
  /** Hold refreshes back while the operator has an unsaved draft. */
  readonly paused?: boolean
}

/** Keeps `deviceManager.getDevice({ deviceId })` fresh. */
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
 * Keeps `deviceManager.getDeviceAggregate({ deviceId })` fresh: at once on a
 * change, at most once per {@link DEVICE_TICK_WINDOW_MS} on telemetry.
 */
export function useDeviceAggregateLiveRefresh(
  deviceId: number,
  options?: DeviceAggregateLiveRefreshOptions,
): void {
  const enabled = options?.enabled
  const paused = options?.paused
  useEventInvalidation(GET_DEVICE_AGGREGATE, DEVICE_AGGREGATE_CHANGE_EVENTS, {
    deviceId,
    input: { deviceId },
    initial: false,
    safetyNetMs: LIVE_REFRESH_SAFETY_NET_MS,
    enabled,
    paused,
  })
  useEventInvalidation(GET_DEVICE_AGGREGATE, DEVICE_AGGREGATE_TICK_EVENTS, {
    deviceId,
    input: { deviceId },
    initial: false,
    debounceMs: DEVICE_TICK_WINDOW_MS,
    enabled,
    paused,
  })
}

/** Keeps `pipelineOrchestrator.getPipelineAssignment({ deviceId })` fresh. */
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
 * Keeps `pipelineRunner.getCameraMetrics({ deviceId })` fresh off the runner's
 * own snapshot tick: a camera nobody analyses costs no request at all.
 */
export function useCameraMetricsLiveRefresh(
  deviceId: number,
  options?: DeviceLiveRefreshOptions,
): void {
  useEventInvalidation(GET_CAMERA_METRICS, [EventCategory.PipelineCameraMetricsSnapshot], {
    deviceId,
    input: { deviceId },
    initial: false,
    debounceMs: CAMERA_METRICS_WINDOW_MS,
    safetyNetMs: LIVE_REFRESH_SAFETY_NET_MS,
    enabled: options?.enabled,
  })
}
