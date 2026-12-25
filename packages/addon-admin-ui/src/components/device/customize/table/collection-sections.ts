/**
 * The ONE registry of the Customize table's collection sections (linked actions, linked
 * devices, linked cameras, "Triggered by", "Controls", providers, "Used by"). Each kind declares a
 * descriptor; the table applies ONE rule to all of them:
 *
 * - a section is listed when it has entries (or a pending / error / notice line) or can add;
 * - its header line always carries the same `SectionAddButton` in the Actions column;
 * - an empty section's body is only "None";
 * - an `advanced` section starts collapsed behind the table's advanced toggle.
 *
 * Which device types get which section is decided here (`appliesTo`), never by a hand-written
 * variant of the table.
 */
import type { DeviceInfo } from '@dominevo/types'
import { EXTENSION_SLOT_ROWS } from '../kinds/ExtensionSlotSections'
import { hasLinkedCameras } from '../kinds/LinkedCamerasRows'

export type CollectionId =
  | 'actions'
  | 'devices'
  | 'cameras'
  | 'triggers'
  | 'controls'
  | 'providers'
  | 'usedBy'

export interface CollectionDescriptor {
  readonly id: CollectionId
  /** Does this device type get the section at all. */
  readonly appliesTo: (device: Pick<DeviceInfo, 'type'>) => boolean
  /** Collapsed by default behind the table's advanced toggle. */
  readonly advanced: boolean
  /** The `kind` of the section's header line. */
  readonly headerKind: string
  /** The `kind` of the line that stands for "no entry", when the kind has one. */
  readonly emptyKind: string | null
  readonly addTestId: string
}

const always = (): boolean => true

/** In table order. */
export const COLLECTIONS: readonly CollectionDescriptor[] = [
  {
    id: 'actions',
    appliesTo: (device) => EXTENSION_SLOT_ROWS['linked-devices'].hosts(device.type),
    advanced: false,
    headerKind: 'actionSection',
    emptyKind: 'actionEmpty',
    addTestId: 'linked-action-section-add',
  },
  {
    id: 'devices',
    appliesTo: (device) => EXTENSION_SLOT_ROWS['linked-devices'].hosts(device.type),
    advanced: false,
    headerKind: 'deviceSection',
    emptyKind: 'deviceEmpty',
    addTestId: 'linked-device-section-add',
  },
  {
    id: 'cameras',
    appliesTo: (device) => hasLinkedCameras(device.type),
    advanced: false,
    headerKind: 'cameraSection',
    emptyKind: 'cameraEmpty',
    addTestId: 'linked-camera-section-add',
  },
  {
    id: 'triggers',
    appliesTo: always,
    advanced: false,
    headerKind: 'triggerSection',
    emptyKind: 'triggerEmpty',
    addTestId: 'trigger-section-add',
  },
  {
    id: 'controls',
    appliesTo: always,
    advanced: false,
    headerKind: 'controlSection',
    emptyKind: 'controlEmpty',
    addTestId: 'control-section-add',
  },
  {
    id: 'providers',
    appliesTo: always,
    advanced: true,
    headerKind: 'providerSection',
    emptyKind: null,
    addTestId: 'provider-section-add',
  },
  {
    id: 'usedBy',
    appliesTo: always,
    advanced: false,
    headerKind: 'usedBySection',
    emptyKind: null,
    addTestId: 'used-by-section-add',
  },
]

export function collectionOf(id: CollectionId): CollectionDescriptor {
  const found = COLLECTIONS.find((c) => c.id === id)
  if (found === undefined) throw new Error(`unknown collection ${id}`)
  return found
}

/** The sections a device type gets, in table order. */
export function collectionIdsFor(device: Pick<DeviceInfo, 'type'>): readonly CollectionId[] {
  return COLLECTIONS.filter((c) => c.appliesTo(device)).map((c) => c.id)
}

/** The collection a header line belongs to, or null for any other line. */
export function collectionOfHeader(kind: string): CollectionDescriptor | null {
  return COLLECTIONS.find((c) => c.headerKind === kind) ?? null
}

/**
 * The ONE show rule. `lines` is what the kind produced (header first, then pending / notice /
 * error / entry lines, or its empty line); `empty` is the line the section shows when it has
 * nothing but can add.
 */
export function shownLines<L extends { readonly kind: string }>(
  collection: CollectionDescriptor,
  lines: readonly L[],
  canAdd: boolean,
  parts: { readonly header: L; readonly empty: L | null },
): readonly L[] {
  const content = lines.filter(
    (line) => line.kind !== collection.headerKind && line.kind !== collection.emptyKind,
  )
  const header = lines.find((line) => line.kind === collection.headerKind) ?? parts.header
  if (content.length > 0) return [header, ...content]
  if (!canAdd) return []
  return parts.empty === null ? [header] : [header, parts.empty]
}
