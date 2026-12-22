/**
 * `getDeviceReport`: one device, and why it is or is not doing its job (the `ops_device` tool).
 *
 * Two rules decide every verdict:
 *  - DISABLED is not BROKEN (D62). A function an operator switched off is named as switched off, with
 *    its reason, and never as a fault; the device an operator disabled is `device`.
 *  - A stage the camera status could not read supports no conclusion (D315): it is `unknownStages`
 *    with the hub's reason, and an empty `switchedOff` is only claimed when the switch read was whole.
 * A part that could not be read is `null` with its reason in `unavailable` (D393). Per device only:
 * the capabilities come from the device's own bindings, never the global cap list (D12).
 */
import type {
  CameraStatus,
  DeviceInfo,
  DeviceReportInput,
  DeviceReportPipeline,
  DeviceReportResult,
  WhyOff,
} from '@dominevo/types'
import { DEVICE_REPORT_BINDING_LIMIT, DEVICE_REPORT_EVENT_LIMIT } from '@dominevo/types'

type ReportedStatus = Pick<
  CameraStatus,
  'assignment' | 'broker' | 'detection' | 'recording' | 'switchedOff' | 'degraded'
>

export interface DeviceReportPorts {
  readonly getDevice: (
    deviceId: number,
  ) => Promise<Pick<
    DeviceInfo,
    'name' | 'type' | 'addonId' | 'location' | 'online' | 'disabled' | 'isCamera'
  > | null>
  readonly getBindings: (
    deviceId: number,
  ) => Promise<{ readonly entries: readonly { capName: string; providerNodeId: string }[] }>
  readonly getStatusAggregate: (deviceId: number) => Promise<Record<string, unknown>>
  readonly getCameraStatus: (deviceId: number) => Promise<ReportedStatus>
  readonly getObjectEvents: (
    deviceId: number,
    limit: number,
  ) => Promise<
    readonly {
      id: number
      timestamp: number
      className?: string | undefined
      trackId?: string | undefined
    }[]
  >
}

/** Ages of the freshest and stalest capability read, and of the last status change. */
export function runtimeFreshness(
  aggregate: Record<string, unknown>,
  now: number,
): NonNullable<DeviceReportResult['runtimeState']> {
  const fetched: number[] = []
  let changed: number | null = null
  for (const [capName, value] of Object.entries(aggregate)) {
    if (typeof value !== 'object' || value === null) continue
    const at = Reflect.get(value, 'lastFetchedAt')
    if (typeof at === 'number' && at > 0) fetched.push(at)
    const changedAt = Reflect.get(value, 'lastChangedAt')
    if (capName === 'device-status' && typeof changedAt === 'number') changed = changedAt
  }
  return {
    newestFetchAgeMs: fetched.length === 0 ? null : Math.max(0, now - Math.max(...fetched)),
    oldestFetchAgeMs: fetched.length === 0 ? null : Math.max(0, now - Math.min(...fetched)),
    statusChangedAgeMs: changed === null || changed <= 0 ? null : now - changed,
  }
}

export function pipelineOf(status: ReportedStatus): DeviceReportPipeline {
  return {
    detectionNodeId: status.assignment.detectionNodeId,
    decoderNodeId: status.assignment.decoderNodeId,
    sourceNodeId: status.assignment.sourceNodeId,
    detection: status.detection
      ? {
          phase: status.detection.phase,
          actualFps: status.detection.actualFps,
          provisioning: status.detection.provisioning.state,
        }
      : null,
    brokerProfiles: status.broker
      ? status.broker.profiles.map((p) => ({ profile: p.profile, status: p.status }))
      : null,
  }
}

/** Why functions of one device are off — D62's disabled-vs-broken. */
export function whyOff(switchedOff: readonly string[], deviceDisabled: boolean): WhyOff[] {
  const out: WhyOff[] = []
  if (deviceDisabled) {
    out.push({ function: 'device', reason: 'the device is disabled by an operator' })
  }
  for (const id of switchedOff) {
    out.push({ function: id, reason: 'switched off by an operator (not a fault)' })
  }
  return out
}

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

async function attempt<T>(
  run: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; reason: string }> {
  try {
    return { ok: true, value: await run() }
  } catch (err) {
    return { ok: false, reason: reasonOf(err) }
  }
}

export async function deviceReport(
  ports: DeviceReportPorts,
  input: DeviceReportInput,
  now: number,
): Promise<DeviceReportResult> {
  const { deviceId } = input
  const unavailable: { [part: string]: string } = {}
  const [deviceRead, bindingsRead, aggregateRead] = await Promise.all([
    attempt(() => ports.getDevice(deviceId)),
    attempt(() => ports.getBindings(deviceId)),
    attempt(() => ports.getStatusAggregate(deviceId)),
  ])
  const blank: DeviceReportResult = {
    deviceId,
    found: null,
    device: null,
    nodes: null,
    bindings: null,
    runtimeState: null,
    pipeline: null,
    recording: null,
    switchedOff: null,
    whyOff: [],
    unknownStages: [],
    recentEvents: null,
    unavailable,
  }
  if (deviceRead.ok && deviceRead.value === null) return { ...blank, found: false }
  if (!deviceRead.ok) unavailable['device'] = deviceRead.reason
  const device = deviceRead.ok ? deviceRead.value : null

  let bindings: DeviceReportResult['bindings'] = null
  let nodes: DeviceReportResult['nodes'] = null
  if (bindingsRead.ok) {
    const names = [...new Set(bindingsRead.value.entries.map((e) => e.capName))]
    bindings = {
      count: names.length,
      caps: names.slice(0, DEVICE_REPORT_BINDING_LIMIT),
      truncated: Math.max(0, names.length - DEVICE_REPORT_BINDING_LIMIT),
    }
    nodes = [...new Set(bindingsRead.value.entries.map((e) => e.providerNodeId))]
  } else unavailable['bindings'] = bindingsRead.reason

  let runtimeState: DeviceReportResult['runtimeState'] = null
  if (aggregateRead.ok) runtimeState = runtimeFreshness(aggregateRead.value, now)
  else unavailable['runtimeState'] = aggregateRead.reason

  let pipeline: DeviceReportResult['pipeline'] = null
  let recording: DeviceReportResult['recording'] = null
  let switchedOff: DeviceReportResult['switchedOff'] = null
  let why = whyOff([], device?.disabled === true)
  let unknownStages: DeviceReportResult['unknownStages'] = []
  let recentEvents: DeviceReportResult['recentEvents'] = null

  if (device?.isCamera === true) {
    const [statusRead, eventsRead] = await Promise.all([
      attempt(() => ports.getCameraStatus(deviceId)),
      attempt(() => ports.getObjectEvents(deviceId, DEVICE_REPORT_EVENT_LIMIT)),
    ])
    if (statusRead.ok) {
      const status = statusRead.value
      pipeline = pipelineOf(status)
      recording = status.recording
        ? { mode: status.recording.mode, active: status.recording.active }
        : null
      // An empty list is a positive claim only when the switch read was whole (D62).
      switchedOff = status.degraded.some((d) => d.stage === 'switches')
        ? null
        : [...status.switchedOff]
      why = whyOff(status.switchedOff, device.disabled)
      unknownStages = status.degraded.map((d) => ({ stage: d.stage, reason: d.reason }))
    } else unavailable['cameraStatus'] = statusRead.reason
    if (eventsRead.ok) {
      recentEvents = eventsRead.value.map((e) => ({
        id: e.id,
        timestamp: e.timestamp,
        className: e.className ?? null,
        trackId: e.trackId ?? null,
      }))
    } else unavailable['recentEvents'] = eventsRead.reason
  }

  return {
    deviceId,
    found: device === null ? null : true,
    device:
      device === null
        ? null
        : {
            name: device.name,
            type: device.type,
            addonId: device.addonId,
            location: device.location,
            online: device.online,
            disabled: device.disabled,
          },
    nodes,
    bindings,
    runtimeState,
    pipeline,
    recording,
    switchedOff,
    whyOff: why,
    unknownStages,
    recentEvents,
    unavailable,
  }
}
