/**
 * What refers to a composed helper's device, and whether an edit moves the
 * reading it publishes (planning#1804). References name a device and read one
 * of its FIELDS, and no owner can move a use to another field: a helper's
 * reading may move only when nothing else refers to its device. The one-time
 * conversion and the operator's save ask the same question here.
 */
import {
  COMPOSER_ADDON_ID,
  CORE_BLOCKS_ADDON_ID,
  type Composition,
  type CompositionFeature,
  type CompositionSourceRef,
  type CoreBlock,
  composedDeviceStableId,
  coreBlockComposition,
  type DeviceReference,
  type DeviceUse,
} from '@dominevo/types'
import { compositionRepointFate } from './repoint-references.js'

/** References to the DEVICE that never read one of its values. */
const DEVICE_ONLY_KINDS: ReadonlySet<DeviceReference['kind']> = new Set([
  'access',
  'notification-mute',
])

export interface HelperReferencePorts {
  /** Null while the stored blocks are not read yet: not known, never none. */
  readonly blocks: () => readonly CoreBlock[] | null
  readonly deviceIdOf: (ref: CompositionSourceRef) => Promise<number | null>
  readonly deviceUse: (deviceId: number) => Promise<DeviceUse>
  /** Every installed addon that keeps device references: each one must answer. */
  readonly referenceOwners: () => Promise<readonly string[]>
  /** Those a read can reach now: only a running provider answers for its addon. */
  readonly registeredOwners: () => Promise<readonly string[]>
}

/**
 * `unlisted`: the helper's device is not there yet. `unread`: an owner of
 * references did not answer. Neither is ever "unused".
 */
export type HelperReferences =
  | { readonly kind: 'unlisted' }
  | { readonly kind: 'unread'; readonly deviceId: number; readonly owners: readonly string[] }
  | { readonly kind: 'read'; readonly deviceId: number; readonly holders: readonly string[] }

/** What uses, or may use, the device of the helper block `blockId`. Rejects when a read does. */
export async function readHelperReferences(
  ports: HelperReferencePorts,
  blockId: string,
): Promise<HelperReferences> {
  const own = { addonId: COMPOSER_ADDON_ID, stableId: composedDeviceStableId(blockId) }
  const deviceId = await ports.deviceIdOf(own)
  if (deviceId === null) return { kind: 'unlisted' }
  const owners = await ports.referenceOwners()
  const registered = new Set(await ports.registeredOwners())
  const absent = owners.filter((owner) => !registered.has(owner))
  if (absent.length > 0) return { kind: 'unread', deviceId, owners: absent }
  const use = await ports.deviceUse(deviceId)
  const answered = new Set(use.providers.filter((p) => p.read !== 'failed').map((p) => p.addonId))
  const unread = [
    ...new Set([
      ...owners.filter((owner) => !answered.has(owner)),
      ...use.providers.filter((p) => p.read === 'failed').map((p) => p.addonId),
    ]),
  ]
  if (unread.length > 0) return { kind: 'unread', deviceId, owners: unread }
  const blocks = ports.blocks()
  if (blocks === null) return { kind: 'unread', deviceId, owners: [CORE_BLOCKS_ADDON_ID] }
  const holders = [
    ...use.references
      .filter((ref) => !DEVICE_ONLY_KINDS.has(ref.kind))
      .filter((ref) => !(ref.owner === CORE_BLOCKS_ADDON_ID && ref.refId === blockId))
      .map((ref) => `${ref.kind} "${ref.label}"`),
    ...readers(blocks, blockId, own),
  ]
  return { kind: 'read', deviceId, holders }
}

/** The other stored compositions that name, or may name, this helper's device. */
function readers(
  blocks: readonly CoreBlock[],
  blockId: string,
  own: CompositionSourceRef,
): readonly string[] {
  return blocks.flatMap((other) => {
    const composition = other.id === blockId ? null : coreBlockComposition(other)
    if (composition === null) return []
    const fate = compositionRepointFate(composition, own, own)
    if (fate.kind === 'untouched') return []
    const named = `composition "${other.name}"`
    return [fate.kind === 'rewrite' ? named : `may be used by ${named}`]
  })
}

function places(feature: CompositionFeature): readonly string[] {
  return feature.kind === 'fields'
    ? Object.keys(feature.fields).map((field) => `${feature.cap}.${field}`)
    : [feature.cap]
}

function roleOf(composition: Composition): string | null {
  return composition.target.kind === 'new' ? (composition.target.role ?? null) : null
}

/**
 * How a save would move what the stored helper publishes, in words; null when
 * it does not. A place the helper gains moves nothing: only a published
 * capability field that goes away, or another role, does.
 */
export function helperReadingChange(stored: Composition | null, next: Composition): string | null {
  if (stored === null || stored.helper === undefined) return null
  const kept = new Set(next.features.flatMap(places))
  const lost = stored.features.flatMap(places).filter((place) => !kept.has(place))
  const from = roleOf(stored)
  const to = roleOf(next)
  const changes = [
    ...(from === to ? [] : [`from ${from ?? 'no role'} to ${to ?? 'no role'}`]),
    ...(lost.length === 0 ? [] : [`${lost.join(', ')} would no longer be published`]),
  ]
  return changes.length === 0 ? null : changes.join('; ')
}
