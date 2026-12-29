/**
 * The camera that leads for each device of a rule (`media.primaryCameras`, D1321): which devices
 * get a row in the editor, what their stored choice is worth now, and the list a change leaves.
 *
 * The devices and the order of their cameras follow the hub: a rule hears a device it names, or one
 * that a camera it names tracks (`matchesDeviceScope`, `deviceScopeExcludes`), and the first linked
 * camera is the first of the hub's own device list (`resolveLinkedMediaCameras`).
 */
import { EVENT_KIND_BY_CAP, type LinkedDevice, type NcPrimaryCamera } from '@dominevo/types'
import type { DeviceNameFields } from '@dominevo/ui-library'
import { projectRuleScope, type RuleScopeDraft } from './rule-scope-model'

/** `listDeviceIdsByCaps` takes at most this many names. */
const MAX_CAPS_PER_QUERY = 16
/** The one capability a camera never shows as its own event (`SELF_CAMERA_EXCLUDED_CAPS` of the hub). */
const NOT_SHOWN_BY_ITSELF = 'motion'

export interface PrimaryCameraFleetDevice extends DeviceNameFields {
  readonly isCamera: boolean
}

export interface NamedCamera {
  readonly id: number
  readonly name: string
}

type LinkedDeviceRef = Pick<LinkedDevice, 'deviceId' | 'producesTrackedEvents'>

export interface CameraLinks {
  readonly deviceId: number
  readonly devices: readonly LinkedDeviceRef[]
}

/** Everything the rows are made of, each part answered by the hub. */
export interface LinkedCamerasRead {
  readonly fleet: readonly PrimaryCameraFleetDevice[]
  readonly links: readonly CameraLinks[]
  /** The devices whose events the rule hears. */
  readonly heardIds: ReadonlySet<number>
  /** The ones that show themselves when they are a camera. */
  readonly selfShownIds: ReadonlySet<number>
}

export interface PrimaryCameraRow {
  readonly device: PrimaryCameraFleetDevice
  /** The linked cameras; the first one leads when nobody chose. */
  readonly cameras: readonly NamedCamera[]
  readonly chosen: NamedCamera | undefined
  /** The chosen camera is no longer linked to the device. */
  readonly isStale: boolean
}

/** A stored choice while the links cannot be read: it is shown as it is, and judged by nobody. */
export interface UnreadPrimaryCameraRow {
  readonly device: DeviceNameFields
  readonly camera: NamedCamera
}

export interface HeardCapQueries {
  /** Capabilities a camera shows as its own event. */
  readonly self: readonly (readonly string[])[]
  readonly other: readonly (readonly string[])[]
}

function chunked(caps: readonly string[]): readonly (readonly string[])[] {
  return Array.from({ length: Math.ceil(caps.length / MAX_CAPS_PER_QUERY) }, (_, i) =>
    caps.slice(i * MAX_CAPS_PER_QUERY, (i + 1) * MAX_CAPS_PER_QUERY),
  )
}

/** The capabilities whose devices the rule hears: those of its chosen kinds of event, else all. */
export function heardCapQueries(sensorKinds: readonly string[] | undefined): HeardCapQueries {
  const kinds = new Set((sensorKinds ?? []).map((kind) => kind.trim().toLowerCase()))
  const caps = Object.entries(EVENT_KIND_BY_CAP)
    .filter(([, descriptor]) => kinds.size === 0 || kinds.has(descriptor.kind))
    .map(([cap]) => cap)
  return {
    self: chunked(caps.filter((cap) => cap !== NOT_SHOWN_BY_ITSELF)),
    other: chunked(caps.filter((cap) => cap === NOT_SHOWN_BY_ITSELF)),
  }
}

interface LinkedSet {
  readonly cameras: readonly NamedCamera[]
  /** The cameras that take a timeline row for it: what a rule on a camera matches. */
  readonly trackedBy: readonly number[]
}

function linkedSetOf(read: LinkedCamerasRead, device: PrimaryCameraFleetDevice): LinkedSet {
  const linking = read.fleet
    .filter((d) => d.isCamera && d.id !== device.id)
    .flatMap((camera) => {
      const link = read.links
        .find((row) => row.deviceId === camera.id)
        ?.devices.find((d) => d.deviceId === device.id)
      return link === undefined ? [] : [{ camera, isTracked: link.producesTrackedEvents !== false }]
    })
  const self = device.isCamera && read.selfShownIds.has(device.id) ? [device] : []
  return {
    cameras: [...self, ...linking.map((l) => l.camera)].map(({ id, name }) => ({ id, name })),
    trackedBy: [
      ...self.map((d) => d.id),
      ...linking.filter((l) => l.isTracked).map((l) => l.camera.id),
    ],
  }
}

function isInScope(
  scope: RuleScopeDraft<number>,
  deviceId: number,
  trackedBy: readonly number[],
): boolean {
  const { include, exclude } = projectRuleScope(scope)
  if (
    include !== undefined &&
    !include.includes(deviceId) &&
    !trackedBy.some((id) => include.includes(id))
  ) {
    return false
  }
  if (exclude === undefined) return true
  if (exclude.includes(deviceId)) return false
  return trackedBy.length === 0 || !trackedBy.every((id) => exclude.includes(id))
}

function cameraNamed(
  fleet: readonly PrimaryCameraFleetDevice[] | undefined,
  id: number,
): NamedCamera {
  return { id, name: fleet?.find((d) => d.id === id)?.name ?? `#${String(id)}` }
}

/**
 * One row for each device of the rule that several cameras see, by name. A device whose chosen
 * camera was unlinked keeps its row with fewer cameras, so the choice can be seen and changed.
 */
export function primaryCameraRows(
  read: LinkedCamerasRead,
  scope: RuleScopeDraft<number>,
  choices: readonly NcPrimaryCamera[] | undefined,
): readonly PrimaryCameraRow[] {
  return read.fleet
    .filter((device) => read.heardIds.has(device.id))
    .flatMap((device): readonly PrimaryCameraRow[] => {
      const { cameras, trackedBy } = linkedSetOf(read, device)
      if (!isInScope(scope, device.id, trackedBy)) return []
      const choice = choices?.find((c) => c.deviceId === device.id)
      const isStale = choice !== undefined && !cameras.some((c) => c.id === choice.cameraId)
      if (cameras.length < 2 && !isStale) return []
      const chosen = choice === undefined ? undefined : cameraNamed(read.fleet, choice.cameraId)
      return [{ device, cameras, chosen, isStale }]
    })
    .sort((a, b) => a.device.name.localeCompare(b.device.name))
}

/** The stored choices alone, while the links cannot be read. */
export function unreadPrimaryCameraRows(
  fleet: readonly PrimaryCameraFleetDevice[] | undefined,
  choices: readonly NcPrimaryCamera[] | undefined,
): readonly UnreadPrimaryCameraRow[] {
  return (choices ?? []).map((choice) => ({
    device: fleet?.find((d) => d.id === choice.deviceId) ?? {
      ...cameraNamed(undefined, choice.deviceId),
      type: 'unknown',
      stableId: '',
    },
    camera: cameraNamed(fleet, choice.cameraId),
  }))
}

/**
 * The choices after one device changed; `undefined` = automatic, its entry goes. Every other entry
 * stays, also one of a device this page could not read. An empty list is sent: it is how the hub is
 * told that the last choice was removed.
 */
export function withPrimaryCameraOf(
  choices: readonly NcPrimaryCamera[] | undefined,
  deviceId: number,
  cameraId: number | undefined,
): readonly NcPrimaryCamera[] {
  const stored = choices ?? []
  if (cameraId === undefined) return stored.filter((c) => c.deviceId !== deviceId)
  if (!stored.some((c) => c.deviceId === deviceId)) return [...stored, { deviceId, cameraId }]
  return stored.map((c) => (c.deviceId === deviceId ? { deviceId, cameraId } : c))
}
