/**
 * Every key the device-manager keeps in its own global settings (planning#1668). None has a form
 * field: they are written through `ctx.settings`, so the addon names them itself and the stale-data
 * audit leaves them alone. A field added to one of the two store shapes does not compile until it is
 * named here, and a spec reads the keys the code writes.
 */
import { DEVICE_ALIAS_BACKFILL_MARKER_KEY, RESERVED_ALIASES_KEY } from './device-alias-actions.js'
import type { AddonStore, DeviceBindingsStore } from './device-meta-types.js'
import { FIELD_CLAIMS_INDEX_KEY } from './field-claims-index.js'
import { LINKED_MANUAL_BACKFILL_MARKER_KEY } from './linked-devices-manual-backfill.js'
import { LOCATION_BACKFILL_MARKER_KEY } from './location-alignment.js'

const STORE_FIELDS: Readonly<Record<keyof AddonStore | keyof DeviceBindingsStore, true>> = {
  nextDeviceId: true,
  deviceBindings: true,
  locations: true,
  locationIcons: true,
  locationDescriptions: true,
  siteZones: true,
  locationZones: true,
  roleDisplayDefaults: true,
}

export const DEVICE_MANAGER_STORE_KEYS: readonly string[] = [
  ...Object.keys(STORE_FIELDS),
  RESERVED_ALIASES_KEY,
  FIELD_CLAIMS_INDEX_KEY,
  DEVICE_ALIAS_BACKFILL_MARKER_KEY,
  LINKED_MANUAL_BACKFILL_MARKER_KEY,
  LOCATION_BACKFILL_MARKER_KEY,
]
