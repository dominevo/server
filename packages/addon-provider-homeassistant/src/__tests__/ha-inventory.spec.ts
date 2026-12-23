import { describe, expect, it } from 'vitest'
import { HA_ORPHAN_ENTITIES_DEVICE_ID, type HaDiscoveredEntity } from '../ha-discovery-types.js'
import { buildHaInventory, type HaRegistryRow } from '../ha-inventory.js'
import type { HaEntityState } from '../ha-types.js'

/**
 * The inventory the adoption lists are built from (planning#1528): groups are recognised with
 * their members, and an entity that has a state but no registry row is listed too.
 */

function state(
  entityId: string,
  value: string,
  attributes: Record<string, unknown>,
): HaEntityState {
  return {
    entity_id: entityId,
    state: value,
    attributes,
    last_changed: '2026-01-01T00:00:00+00:00',
    last_updated: '2026-01-01T00:00:00+00:00',
  }
}

function registryRow(entityId: string, extra: Record<string, unknown> = {}): HaRegistryRow {
  return {
    entity_id: entityId,
    unique_id: `uid-${entityId}`,
    device_id: null,
    name: null,
    original_name: null,
    platform: 'template',
    area_id: null,
    device_class: null,
    original_device_class: null,
    disabled_by: null,
    ...extra,
  }
}

function orphans(
  rawEntities: readonly HaRegistryRow[],
  states: Readonly<Record<string, HaEntityState>>,
): readonly HaDiscoveredEntity[] {
  const inventory = buildHaInventory({ rawDevices: [], rawEntities, rawAreas: [], states })
  return inventory.find((d) => d.haDeviceId === HA_ORPHAN_ENTITIES_DEVICE_ID)?.entities ?? []
}

describe('buildHaInventory — groups', () => {
  it('marks a registered group-platform entity as a group with the members its state lists', () => {
    const [entity] = orphans([registryRow('switch.all_pumps', { platform: 'group' })], {
      'switch.all_pumps': state('switch.all_pumps', 'on', {
        entity_id: ['switch.pump_a', 'switch.pump_b', 'switch.pump_c'],
      }),
    })
    expect(entity?.group).toEqual({
      members: ['switch.pump_a', 'switch.pump_b', 'switch.pump_c'],
    })
    expect(entity?.unregistered).toBeUndefined()
  })

  it('says the members are unknown, not zero, when a registered group has no state', () => {
    const [entity] = orphans([registryRow('cover.all_blinds', { platform: 'group' })], {})
    expect(entity?.group).toEqual({ members: null })
  })

  it('does not call a plain registered entity a group', () => {
    const [entity] = orphans([registryRow('switch.pump_a')], {
      'switch.pump_a': state('switch.pump_a', 'on', {}),
    })
    expect(entity?.group).toBeUndefined()
  })
})

describe('buildHaInventory — entities with a state and no registry row', () => {
  it('lists a mapped entity that only has a state, flagged as unregistered', () => {
    const listed = orphans([], {
      'switch.yaml_pumps': state('switch.yaml_pumps', 'off', {
        friendly_name: 'Yaml pumps',
        entity_id: ['switch.pump_a', 'switch.pump_b'],
      }),
    })
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({
      entityId: 'switch.yaml_pumps',
      name: 'Yaml pumps',
      state: 'off',
      unregistered: true,
      group: { members: ['switch.pump_a', 'switch.pump_b'] },
    })
    expect(listed[0]?.mappedTo).not.toBeNull()
  })

  it('lists a state-only entity that is not a group without group info', () => {
    const [entity] = orphans([], {
      'switch.yaml_relay': state('switch.yaml_relay', 'on', {}),
    })
    expect(entity?.unregistered).toBe(true)
    expect(entity?.group).toBeUndefined()
  })

  it('does not read a member list as a group outside the domains that can be grouped', () => {
    const [entity] = orphans([], {
      'scene.evening': state('scene.evening', 'unknown', {
        entity_id: ['light.sofa', 'light.table'],
      }),
    })
    expect(entity?.entityId).toBe('scene.evening')
    expect(entity?.group).toBeUndefined()
  })

  it('never lists a state whose registry row is disabled or attached to a device', () => {
    const inventory = buildHaInventory({
      rawDevices: [{ id: 'dev-1', name: 'Relay box', disabled_by: null }],
      rawEntities: [
        registryRow('switch.disabled_one', { disabled_by: 'user' }),
        registryRow('switch.on_device', { device_id: 'dev-1' }),
      ],
      rawAreas: [],
      states: {
        'switch.disabled_one': state('switch.disabled_one', 'on', {}),
        'switch.on_device': state('switch.on_device', 'on', {}),
      },
    })
    expect(inventory.find((d) => d.haDeviceId === HA_ORPHAN_ENTITIES_DEVICE_ID)).toBeUndefined()
    expect(inventory.find((d) => d.haDeviceId === 'dev-1')?.entities).toHaveLength(1)
  })
})
