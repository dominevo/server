/**
 * `getUnhealthyDevices`: every enabled device that is unhealthy, with a typed reason (the
 * `ops_unhealthy_devices` tool).
 *
 * The health digest (in-memory state only, rebuilt every few minutes) supplies the camera
 * findings; the four reasons it cannot hold (it makes no cross-node read) come from the composed
 * camera status and the device list, on demand:
 *  - DISABLED is not BROKEN (D62): a device an operator disabled is skipped, a function an operator
 *    switched off is never a fault (`switchedOff`, the digest's detection findings included).
 *  - A stage the status could not read supports no conclusion (D315): the camera is listed under
 *    `unknown` with the hub's stage and reason, never as healthy.
 *  - A source that failed to read is `null` with its reason (D393), never an empty list.
 */
import type {
  CameraStatus,
  HealthDigest,
  HealthFinding,
  UnhealthyDevice,
  UnhealthyDevicesResult,
  UnhealthyReason,
} from '@dominevo/types'
import { UNHEALTHY_DEVICES_LIMIT } from '@dominevo/types'

export type UnhealthyStatus = Pick<
  CameraStatus,
  'deviceId' | 'assignment' | 'detection' | 'recording' | 'switchedOff' | 'degraded'
>

export interface UnhealthyDevicesPorts {
  readonly listDevices: () => Promise<
    readonly {
      id: number
      name: string
      online?: boolean | undefined
      disabled?: boolean | undefined
    }[]
  >
  readonly readStatuses: () => Promise<readonly UnhealthyStatus[]>
  /** The latest health digest; `null` until the first tick. In memory: it cannot fail. */
  readonly latestDigest: () => HealthDigest | null
}

/** Detection-side digest findings stop meaning anything when an operator switched detection off. */
const DETECTION_FINDINGS: ReadonlySet<HealthFinding['kind']> = new Set([
  'motion-without-detections',
  'detections-under-floor',
  'inference-too-slow',
  'frames-shed',
])

/** The typed reasons one camera is unhealthy; pure, driven by the status alone. */
export function cameraStatusReasons(status: UnhealthyStatus): UnhealthyReason[] {
  const out: UnhealthyReason[] = []
  const readable = (stage: string): boolean => !status.degraded.some((d) => d.stage === stage)
  const off = (id: UnhealthyStatus['switchedOff'][number]): boolean =>
    status.switchedOff.includes(id)
  if (status.detection?.provisioning.state === 'failed' && !off('object-detection')) {
    out.push({
      code: 'detection-provisioning-failed',
      detail: status.detection.provisioning.error ?? 'detection provisioning failed',
    })
  }
  if (
    status.assignment.detectionNodeId === null &&
    !(status.assignment.reasons.detection ?? '').startsWith('armed:') &&
    !off('object-detection') &&
    readable('detection')
  ) {
    out.push({
      code: 'detection-not-assigned',
      detail: 'no node runs detection for this camera and it is not switched off',
    })
  }
  if (
    status.recording !== null &&
    status.recording.mode === 'continuous' &&
    !status.recording.active &&
    !off('recording') &&
    readable('recording')
  ) {
    out.push({
      code: 'recording-inactive',
      detail: 'continuous recording is configured but not recording and not switched off',
    })
  }
  return out
}

function digestReasons(
  findings: readonly HealthFinding[],
  status: UnhealthyStatus | undefined,
): UnhealthyReason[] {
  const detectionOff = status?.switchedOff.includes('object-detection') === true
  return findings
    .filter((f) => !(detectionOff && DETECTION_FINDINGS.has(f.kind)))
    .map((f) => ({ code: f.kind, detail: `${f.what} ${f.action}`.trim(), severity: f.severity }))
}

export async function unhealthyDevices(
  ports: UnhealthyDevicesPorts,
): Promise<UnhealthyDevicesResult> {
  const unavailable: { [part: string]: string } = {}
  const [devicesRead, statusesRead] = await Promise.allSettled([
    ports.listDevices(),
    ports.readStatuses(),
  ])
  const digest = ports.latestDigest()
  const digestAt = digest === null ? null : digest.generatedAt
  const base = { truncated: 0, unknown: [], unknownTruncated: 0, digestAt }
  if (devicesRead.status === 'rejected') {
    return {
      ...base,
      checked: null,
      unhealthy: null,
      unavailable: { devices: reasonOf(devicesRead.reason) },
    }
  }
  if (statusesRead.status === 'rejected')
    unavailable['cameraStatuses'] = reasonOf(statusesRead.reason)
  const statuses = new Map<number, UnhealthyStatus>(
    statusesRead.status === 'fulfilled' ? statusesRead.value.map((s) => [s.deviceId, s]) : [],
  )
  const digestByCamera = new Map<number, HealthFinding[]>()
  for (const f of digest?.findings ?? []) {
    if (f.subject.type !== 'camera') continue
    const list = digestByCamera.get(f.subject.deviceId) ?? []
    list.push(f)
    digestByCamera.set(f.subject.deviceId, list)
  }

  const enabled = devicesRead.value.filter((d) => d.disabled !== true)
  const unhealthy: UnhealthyDevice[] = []
  const unknown: UnhealthyDevicesResult['unknown'][number][] = []
  for (const device of enabled) {
    const reasons: UnhealthyReason[] = []
    if (device.online === false) {
      reasons.push({ code: 'offline', detail: 'the provider reports the device offline' })
    } else {
      const status = statuses.get(device.id)
      if (status !== undefined) {
        reasons.push(...cameraStatusReasons(status))
        if (status.degraded.length > 0) {
          unknown.push({
            deviceId: device.id,
            name: device.name,
            stages: status.degraded.map((d) => ({ stage: d.stage, reason: d.reason })),
          })
        }
      }
      reasons.push(...digestReasons(digestByCamera.get(device.id) ?? [], status))
    }
    if (reasons.length > 0) unhealthy.push({ deviceId: device.id, name: device.name, reasons })
  }
  return {
    checked: enabled.length,
    unhealthy: unhealthy.slice(0, UNHEALTHY_DEVICES_LIMIT),
    truncated: Math.max(0, unhealthy.length - UNHEALTHY_DEVICES_LIMIT),
    unknown: unknown.slice(0, UNHEALTHY_DEVICES_LIMIT),
    unknownTruncated: Math.max(0, unknown.length - UNHEALTHY_DEVICES_LIMIT),
    digestAt,
    unavailable,
  }
}

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))
