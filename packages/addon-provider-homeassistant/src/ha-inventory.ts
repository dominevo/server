import { mapHaEntityToDominevo } from './ha-domain-mapping.js'
import { deriveIntegrationDomain } from './ha-integration-domain.js'
import {
  HA_ORPHAN_ENTITIES_DEVICE_ID,
  type HaDiscoveredDevice,
  type HaDiscoveredEntity,
  type HaEntityCategory,
} from './ha-discovery-types.js'
import type { HaEntityState } from './ha-types.js'

/** One raw row of a Home Assistant registry list. */
export type HaRegistryRow = Readonly<Record<string, unknown>>

export interface HaInventoryInput {
  readonly rawDevices: readonly HaRegistryRow[]
  readonly rawEntities: readonly HaRegistryRow[]
  readonly rawAreas: readonly HaRegistryRow[]
  /** Every entity state the broker holds, keyed by entity id. */
  readonly states: Readonly<Record<string, HaEntityState>>
}

/** Marks a row synthesised from a state that has no registry row. Never a registry key. */
const UNREGISTERED = '__unregistered__'

/** The domains Home Assistant can build a group in. A member list elsewhere (a scene) is not one. */
const GROUPABLE_DOMAINS: ReadonlySet<string> = new Set([
  'binary_sensor',
  'button',
  'cover',
  'event',
  'fan',
  'light',
  'lock',
  'media_player',
  'notify',
  'sensor',
  'switch',
  'valve',
])

interface GroupFieldInput {
  readonly domain: string
  /** The registry `platform` of the entity's row. */
  readonly platform: unknown
  /** The entity has a state and no registry row. */
  readonly unregistered: boolean
  readonly attributes: Readonly<Record<string, unknown>>
  readonly hasState: boolean
}

type GroupField = Pick<HaDiscoveredEntity, 'group'>

/**
 * Whether an entity is a group, and its members. A registry row says so by its platform; an
 * entity without a row is one when a groupable domain lists member entity ids in its state.
 * Members come from the state's `entity_id` attribute; without a state they are unknown (`null`).
 */
function groupField(input: GroupFieldInput): GroupField {
  const raw = input.attributes['entity_id']
  const listed = Array.isArray(raw)
    ? raw.filter((m): m is string => typeof m === 'string' && m.length > 0)
    : null
  if (input.platform === 'group') {
    return { group: { members: input.hasState && listed !== null ? listed : null } }
  }
  if (!input.unregistered) return {}
  if (listed === null || listed.length === 0 || !GROUPABLE_DOMAINS.has(input.domain)) return {}
  return { group: { members: listed } }
}

/**
 * Map the raw registries and the state snapshot to the addon's inventory. Pure: the caller does
 * the I/O. Entities without a device are collected under the synthetic
 * {@link HA_ORPHAN_ENTITIES_DEVICE_ID} bucket.
 */
export function buildHaInventory(input: HaInventoryInput): HaDiscoveredDevice[] {
  const { rawDevices, rawEntities, rawAreas, states: stateSnapshot } = input

  // Build area id → name lookup.
  const areaById = new Map<string, string>()
  for (const raw of rawAreas) {
    const areaId = typeof raw['area_id'] === 'string' ? raw['area_id'] : null
    const name = typeof raw['name'] === 'string' ? raw['name'] : null
    if (areaId && name) areaById.set(areaId, name)
  }

  // Normalise and bucket entities by device id; skip disabled ones (they are
  // inert in HA — no state — so adopting them would surface dead children).
  // Rows with `device_id === null` (helpers / template / daily stats) go into
  // a synthetic orphan bucket so the Entities adoption tab can import them
  // as standalone devices — they never appear as Devices-tab candidates.
  const entitiesByDevice = new Map<string, (typeof rawEntities)[number][]>()
  const orphanRaws: (typeof rawEntities)[number][] = []
  // Every id the registry knows, disabled rows included: a state under one of these is never
  // "unregistered".
  const registeredIds = new Set<string>()
  for (const raw of rawEntities) {
    const entityId = typeof raw['entity_id'] === 'string' ? raw['entity_id'] : null
    if (entityId) registeredIds.add(entityId)
    const deviceId = typeof raw['device_id'] === 'string' ? raw['device_id'] : null
    const disabledBy =
      raw['disabled_by'] !== null && raw['disabled_by'] !== undefined
        ? String(raw['disabled_by'])
        : null
    if (!entityId || disabledBy !== null) continue
    if (!deviceId) {
      orphanRaws.push(raw)
      continue
    }
    const bucket = entitiesByDevice.get(deviceId)
    if (bucket) bucket.push(raw)
    else entitiesByDevice.set(deviceId, [raw])
  }

  const mapRawEntity = (
    raw: (typeof rawEntities)[number],
    deviceAreaName: string | null,
  ): HaDiscoveredEntity => {
    const entityId = String(raw['entity_id'])
    const domain = entityId.split('.')[0] ?? entityId
    const stateEntry: HaEntityState | undefined = stateSnapshot[entityId]
    const unregistered = raw[UNREGISTERED] === true
    const attributes = stateEntry?.attributes ?? {}
    // device_class precedence: entity-registry override → integration
    // default → live state attribute. Many integrations (energy plugs,
    // ESPHome, Zigbee) surface device_class ONLY in the state attributes,
    // not the entity registry; without the attribute fallback those
    // sensors map to enum-sensor and lose their unit/typed role.
    const deviceClass =
      typeof raw['device_class'] === 'string'
        ? raw['device_class']
        : typeof raw['original_device_class'] === 'string'
          ? raw['original_device_class']
          : typeof attributes['device_class'] === 'string'
            ? attributes['device_class']
            : null
    const unit =
      typeof attributes['unit_of_measurement'] === 'string'
        ? attributes['unit_of_measurement']
        : null
    const rawOptions = attributes['options']
    const options: string[] | null =
      Array.isArray(rawOptions) && rawOptions.length > 0
        ? (rawOptions as unknown[]).filter((x): x is string => typeof x === 'string')
        : null
    // Entity's OWN area (entity-registry `area_id`) wins; else inherit the
    // parent device's area. Either may be null → entity has no area.
    const entityAreaId = typeof raw['area_id'] === 'string' ? raw['area_id'] : null
    const entityArea = entityAreaId
      ? (areaById.get(entityAreaId) ?? deviceAreaName)
      : deviceAreaName
    // HA `entity_category` ('config' | 'diagnostic' | null) drives the
    // accordion section. Any other/unknown value collapses to null (control).
    const rawCategory = raw['entity_category']
    const entityCategory: HaEntityCategory | null =
      rawCategory === 'config' || rawCategory === 'diagnostic' ? rawCategory : null
    const mapping = mapHaEntityToDominevo({ domain, deviceClass, attributes })
    const friendlyName =
      typeof raw['name'] === 'string' && raw['name']
        ? raw['name']
        : typeof raw['original_name'] === 'string' && raw['original_name']
          ? raw['original_name']
          : ((typeof attributes['friendly_name'] === 'string'
              ? attributes['friendly_name']
              : null) ?? entityId)

    return {
      entityId,
      domain,
      name: friendlyName,
      state: stateEntry?.state ?? 'unknown',
      deviceClass,
      unitOfMeasurement: unit,
      area: entityArea,
      options,
      entityCategory,
      mappedTo: mapping
        ? {
            deviceType: mapping.deviceType,
            role: mapping.role,
            capabilities: [...mapping.capabilities],
            features: mapping.features ? [...mapping.features] : [],
            ...(mapping.supportedFeatures !== undefined
              ? { supportedFeatures: mapping.supportedFeatures }
              : {}),
            ...(mapping.dateTimeFormat !== undefined
              ? { dateTimeFormat: mapping.dateTimeFormat }
              : {}),
          }
        : null,
      alreadyAdopted: false,
      adoptedCamDeviceId: null,
      ...groupField({
        domain,
        platform: raw['platform'],
        unregistered,
        attributes,
        hasState: stateEntry !== undefined,
      }),
      ...(unregistered ? { unregistered: true } : {}),
    }
  }

  // An entity with a state and no registry row (YAML without a `unique_id`) is a standalone
  // candidate like any device-less registry row. The row is synthesised from the entity id alone.
  for (const entityId of Object.keys(stateSnapshot)) {
    if (registeredIds.has(entityId)) continue
    orphanRaws.push({ entity_id: entityId, [UNREGISTERED]: true })
  }

  const out: HaDiscoveredDevice[] = []

  for (const rawDev of rawDevices) {
    const devId = typeof rawDev['id'] === 'string' ? rawDev['id'] : null
    if (!devId) continue
    const disabledBy =
      rawDev['disabled_by'] !== null && rawDev['disabled_by'] !== undefined
        ? String(rawDev['disabled_by'])
        : null
    if (disabledBy !== null) continue

    const areaIdRaw = typeof rawDev['area_id'] === 'string' ? rawDev['area_id'] : null
    // Parent device's resolved area name — also the per-entity fallback area
    // when an entity has no area of its own.
    const deviceAreaName = areaIdRaw ? (areaById.get(areaIdRaw) ?? null) : null
    const entBucket = entitiesByDevice.get(devId) ?? []

    const entities: HaDiscoveredEntity[] = entBucket.map((raw) => mapRawEntity(raw, deviceAreaName))

    const devName =
      typeof rawDev['name_by_user'] === 'string' && rawDev['name_by_user']
        ? rawDev['name_by_user']
        : typeof rawDev['name'] === 'string' && rawDev['name']
          ? rawDev['name']
          : entBucket[0]
            ? String(entBucket[0]['name'] ?? entBucket[0]['original_name'] ?? devId)
            : devId

    // Integration domain — the dominant REAL `entity_registry.platform`
    // across this device's entities (noise platforms excluded). Surfaced so
    // the adoption modal can fuzzy-search by integration (e.g. `dreame_vacuum`).
    const entityPlatforms = entBucket.map((raw) =>
      typeof raw['platform'] === 'string' ? raw['platform'] : null,
    )
    const integration = deriveIntegrationDomain(entityPlatforms)

    out.push({
      haDeviceId: devId,
      name: devName,
      area: deviceAreaName,
      manufacturer: typeof rawDev['manufacturer'] === 'string' ? rawDev['manufacturer'] : null,
      model: typeof rawDev['model'] === 'string' ? rawDev['model'] : null,
      swVersion: typeof rawDev['sw_version'] === 'string' ? rawDev['sw_version'] : null,
      integration,
      entityCount: entities.length,
      entities,
      alreadyAdopted: false,
      adoptedCamDeviceId: null,
    })
  }

  if (orphanRaws.length > 0) {
    const entities = orphanRaws.map((raw) => mapRawEntity(raw, null))
    const entityPlatforms = orphanRaws.map((raw) =>
      typeof raw['platform'] === 'string' ? raw['platform'] : null,
    )
    out.push({
      haDeviceId: HA_ORPHAN_ENTITIES_DEVICE_ID,
      name: 'Standalone entities',
      area: null,
      manufacturer: null,
      model: null,
      swVersion: null,
      integration: deriveIntegrationDomain(entityPlatforms),
      entityCount: entities.length,
      entities,
      alreadyAdopted: false,
      adoptedCamDeviceId: null,
    })
  }

  return out
}
