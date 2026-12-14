/**
 * device-info-model — the Device info card's rows, pure: the capabilities a device has, its hardware
 * facts and identifiers in a fixed order, its bindings and the identity links that concern it. Same
 * rules as the web device page.
 */
import type {
  DeviceBinding,
  DeviceIdentifier,
  IdentityLink,
  IdentityLinksAnswer,
} from './detail-schemas.js'

const CAPABILITY_LABELS: Readonly<Record<string, string>> = {
  streaming: 'Streaming',
  detection: 'Detection',
  recording: 'Recording',
  audio: 'Audio',
  snapshot: 'Snapshot',
  motion: 'Motion',
  ptz: 'PTZ',
  webrtc: 'WebRTC',
  onvif: 'ONVIF',
  analytics: 'Analytics',
  'battery-operated': 'Battery',
  'native-snapshot': 'Native snapshot',
  'pan-tilt-zoom': 'PTZ',
  'two-way-audio': 'Two-way audio',
  'doorbell-button': 'Doorbell',
  rebootable: 'Rebootable',
  'vacuum-has-ai': 'AI obstacle avoidance',
  'mower-has-targeted-mowing': 'Targeted mowing',
}

/** A capability's product name; one the table does not know prints its id. */
export function capabilityLabel(id: string): string {
  return CAPABILITY_LABELS[id] ?? id
}

/** Capabilities every device binds for the hub's own use: not something the device "can do". */
const INFRA_CAPS: ReadonlySet<string> = new Set(['device-status', 'feature-probe', 'device-ops'])

/** A binding served by another addon than the device's own, or contributed by a collection. */
export function isWrapperBinding(
  entry: Pick<DeviceBinding, 'collectionSource' | 'providerAddonId' | 'nativeAddonId'>,
): boolean {
  return entry.collectionSource || entry.providerAddonId !== entry.nativeAddonId
}

/**
 * What the device can do: its declared features, else the capabilities its own addon binds. Empty
 * while neither is known.
 */
export function capabilityIds(
  features: readonly string[],
  bindings: readonly DeviceBinding[] | null,
): readonly string[] {
  if (features.length > 0) return features
  if (bindings === null) return []
  const native = bindings
    .filter((entry) => !isWrapperBinding(entry) && !INFRA_CAPS.has(entry.capName))
    .map((entry) => entry.capName)
  return [...new Set(native)]
}

export interface FactRow {
  readonly key: string
  readonly label: string
  readonly value: string
}

const HARDWARE_ORDER: readonly string[] = [
  'manufacturer',
  'model',
  'hardware',
  'firmware',
  'serialNumber',
  'uid',
  'mac',
  'itemNo',
]

/** `serialNumber` as `Serial Number`. */
export function factLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .trim()
  return words === '' ? key : `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

/** The known hardware facts first, in their fixed order, then whatever else the device reported. */
export function hardwareRows(metadata: Readonly<Record<string, string>>): readonly FactRow[] {
  const known = HARDWARE_ORDER.filter((key) => key in metadata)
  const extras = Object.keys(metadata)
    .filter((key) => !HARDWARE_ORDER.includes(key))
    .sort()
  return [...known, ...extras].map((key) => ({
    key,
    label: factLabel(key),
    value: metadata[key] ?? '',
  }))
}

const IDENTIFIER_ORDER: readonly string[] = [
  'mac',
  'serial',
  'vendor-uid',
  'machine-uuid',
  'hostname',
  'ip',
]

export interface IdentifierRow {
  readonly key: string
  readonly kind: string
  readonly value: string
  readonly derived: boolean
}

/** The identifiers in their fixed order; a kind outside it is not shown, as on the web page. */
export function identifierRows(identifiers: readonly DeviceIdentifier[]): readonly IdentifierRow[] {
  return IDENTIFIER_ORDER.flatMap((kind) =>
    identifiers
      .filter((id) => id.kind === kind)
      .map((id, index) => ({
        key: `${kind}#${String(index)}`,
        kind,
        value: id.value,
        derived: id.derived,
      })),
  )
}

export type IdentityRelation = 'same-device' | 'powers' | 'powered-by'
export interface IdentityLinkRow {
  readonly id: string
  readonly relation: IdentityRelation
  readonly proposed: boolean
  /** The other side: its device id when the hub knows the device, and how the provider names it. */
  readonly otherDeviceId: number | null
  readonly otherStableId: string
  readonly otherAddonId: string
}

function relationOf(link: IdentityLink, deviceId: number): IdentityRelation {
  if (link.kind === 'same-device') return 'same-device'
  return link.a.deviceId === deviceId ? 'powers' : 'powered-by'
}

/** The links that concern this device, dismissed ones left out. `null`: the store has not loaded. */
export function identityLinkRows(
  answer: IdentityLinksAnswer,
  deviceId: number,
): readonly IdentityLinkRow[] | null {
  if (answer.status === 'not-loaded') return null
  return answer.links
    .filter((link) => link.state !== 'dismissed')
    .map((link) => {
      const other = link.a.deviceId === deviceId ? link.b : link.a
      return {
        id: link.id,
        relation: relationOf(link, deviceId),
        proposed: link.state === 'proposed',
        otherDeviceId: other.deviceId,
        otherStableId: other.stableId,
        otherAddonId: other.addonId,
      }
    })
}
