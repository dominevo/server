/**
 * The smart picker's decisions at the size it has to survive: HUNDREDS of
 * devices of ONE type. Byte-identical to the viewer's copy of this spec
 * (`scripts/check-device-selection-in-sync.ts`).
 */
import { type Area, areaIncludes, areaPath } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  applyPickerFilters,
  chipOverflow,
  clearPickerGroup,
  filterPickerDevices,
  flattenPickerGrouping,
  flattenPickerRows,
  groupPickerDevices,
  groupPickerDevicesBy,
  isGroupExpanded,
  PICKER_CHIP_LIMIT,
  PICKER_DEFAULT_GROUP_BY,
  PICKER_GROUP_BY_MODES,
  PICKER_GROUP_COLLAPSE_AT,
  PICKER_NO_AREAS,
  PICKER_NO_FILTERS,
  PICKER_NONE_KEY,
  PICKER_PAGE_SIZE,
  type PickerDevice,
  type PickerAreasRead,
  pageRows,
  parsePickerGroupBy,
  pickerFacetFilterShown,
  pickerFacetOptions,
  pickerFiltersActive,
  pickerHiddenSelectedCount,
  pickerRowFacts,
  pickerAreaFilterSuspended,
  resetPickerFilters,
  selectPickerGroup,
  togglePickerDevice,
  togglePickerKey,
} from '../device-picker-model.js'

/** 500 sensors in 5 rooms — 100 per room, every one called "Temperatura". */
function fleetOfSensors(): readonly PickerDevice[] {
  const rooms = ['Hall', 'Kitchen', 'Camera', 'Bathroom', 'Studio']
  return Array.from({ length: 500 }, (_, i) => ({
    id: 1000 + i,
    name: 'Temperatura',
    type: 'sensor',
    location: rooms[i % rooms.length] ?? null,
    detail: `Container ${String(i)}`,
  }))
}

const NO_TOGGLES: ReadonlyMap<string, boolean> = new Map()

describe('device picker model — 500 devices of one type', () => {
  it('groups them by (type, room): five groups of 100, each COLLAPSED at rest', () => {
    const groups = groupPickerDevices(fleetOfSensors(), [])
    expect(groups.map((g) => [g.type, g.location, g.devices.length])).toEqual([
      ['sensor', 'Bathroom', 100],
      ['sensor', 'Camera', 100],
      ['sensor', 'Hall', 100],
      ['sensor', 'Kitchen', 100],
      ['sensor', 'Studio', 100],
    ])
    for (const group of groups) expect(isGroupExpanded(group, NO_TOGGLES, false)).toBe(false)
    // At rest the list is FIVE header rows, not 505.
    const rows = flattenPickerRows(groups, [], NO_TOGGLES, false)
    expect(rows).toHaveLength(5)
  })

  it('a capped render draws at most one page, and says how many are left', () => {
    const groups = groupPickerDevices(fleetOfSensors(), [])
    const everyGroupOpen = new Map(groups.map((g) => [g.key, true]))
    const rows = flattenPickerRows(groups, [], everyGroupOpen, false)
    expect(rows).toHaveLength(505)
    const page = pageRows(rows, PICKER_PAGE_SIZE)
    expect(page.rows).toHaveLength(PICKER_PAGE_SIZE)
    expect(page.remaining).toBe(505 - PICKER_PAGE_SIZE)
  })

  it('search is an AND over name, room, container and id', () => {
    const devices = fleetOfSensors()
    expect(filterPickerDevices(devices, 'temperatura hall')).toHaveLength(100)
    expect(filterPickerDevices(devices, 'container 42').map((d) => d.id)).toContain(1042)
    expect(filterPickerDevices(devices, '1499').map((d) => d.id)).toEqual([1499])
    expect(filterPickerDevices(devices, 'sensor kitchen')).toHaveLength(100)
    expect(filterPickerDevices(devices, '   ')).toHaveLength(500)
    expect(filterPickerDevices(devices, 'garage')).toHaveLength(0)
  })

  it('a search result is expanded even when the group is big', () => {
    const matches = filterPickerDevices(fleetOfSensors(), 'hall')
    const [group] = groupPickerDevices(matches, [])
    expect(group?.devices.length).toBeGreaterThan(PICKER_GROUP_COLLAPSE_AT)
    expect(group !== undefined && isGroupExpanded(group, NO_TOGGLES, true)).toBe(true)
  })

  it('a group holding a selected device is open; the operator toggle wins', () => {
    const [group] = groupPickerDevices(fleetOfSensors(), [1000])
    expect(group).toBeDefined()
    if (group === undefined) return
    expect(group.selectedCount).toBe(0)
    const [hall] = groupPickerDevices(fleetOfSensors(), [1000]).filter((g) => g.location === 'Hall')
    expect(hall?.selectedCount).toBe(1)
    expect(hall !== undefined && isGroupExpanded(hall, NO_TOGGLES, false)).toBe(true)
    const closed = new Map([[hall?.key ?? '', false]])
    expect(hall !== undefined && isGroupExpanded(hall, closed, false)).toBe(false)
  })

  it('select all / clear act on ONE group and keep everything else', () => {
    const groups = groupPickerDevices(fleetOfSensors(), [])
    const hall = groups.find((g) => g.location === 'Hall')
    expect(hall).toBeDefined()
    if (hall === undefined) return
    // 7 is not in the fleet, 1001 is in Kitchen, 1005 is in Hall.
    const kept = [7, 1001, 1005]
    const all = selectPickerGroup(kept, hall)
    expect(all).toHaveLength(102)
    expect(all.slice(0, 3)).toEqual([7, 1001, 1005])
    // Idempotent: the ones already there are not added twice.
    expect(selectPickerGroup(all, hall)).toEqual(all)
    const cleared = clearPickerGroup(all, hall)
    expect(cleared).toEqual([7, 1001])
  })

  it('select all under a search adds only what the search shows', () => {
    const matches = filterPickerDevices(fleetOfSensors(), 'hall container 45')
    const [group] = groupPickerDevices(matches, [])
    expect(group).toBeDefined()
    if (group === undefined) return
    const picked = selectPickerGroup([], group)
    expect(picked.length).toBe(matches.length)
    expect(picked.length).toBeGreaterThan(0)
    expect(picked.length).toBeLessThan(100)
  })

  it('toggle adds and removes one id, keeping the order of the rest', () => {
    expect(togglePickerDevice([3, 1], 2)).toEqual([3, 1, 2])
    expect(togglePickerDevice([3, 1, 2], 1)).toEqual([3, 2])
  })

  it('the chips stop at the limit and count the rest', () => {
    const ids = Array.from({ length: 40 }, (_, i) => i)
    const folded = chipOverflow(ids, false)
    expect(folded.shown).toHaveLength(PICKER_CHIP_LIMIT)
    expect(folded.hidden).toBe(40 - PICKER_CHIP_LIMIT)
    expect(chipOverflow(ids, true).shown).toHaveLength(40)
    expect(chipOverflow([1, 2], false)).toEqual({ shown: [1, 2], hidden: 0 })
  })

  it('a device with no type or room is grouped last, never dropped', () => {
    const groups = groupPickerDevices(
      [
        { id: 1, name: 'B' },
        { id: 2, name: 'A', type: 'camera', location: 'Hall' },
        { id: 3, name: 'C', type: 'camera', location: '' },
      ],
      [],
    )
    expect(groups.map((g) => [g.type, g.location])).toEqual([
      ['camera', 'Hall'],
      ['camera', null],
      [null, null],
    ])
  })
})

describe('string ids — node and package pickers (D637)', () => {
  const nodes = [
    { id: 'agent-b', name: 'Mac mini', type: 'agent', location: 'online' },
    { id: 'hub', name: 'Hub', type: 'hub', location: 'online' },
  ]
  it('groups, toggles and clears string ids exactly as numeric ones', () => {
    const groups = groupPickerDevices(nodes, ['hub'])
    expect(groups.map((g) => g.type)).toEqual(['agent', 'hub'])
    expect(togglePickerDevice(['hub'], 'agent-b')).toEqual(['hub', 'agent-b'])
    expect(clearPickerGroup(['hub', 'agent-b'], groups[0]!)).toEqual(['hub'])
  })
  it('breaks a name tie on the id for strings too', () => {
    const tied = groupPickerDevices(
      [
        { id: 'b', name: 'X' },
        { id: 'a', name: 'X' },
      ],
      [],
    )
    expect(tied[0]!.devices.map((d) => d.id)).toEqual(['a', 'b'])
  })
})

/**
 * "Group by" — Area (default) / Location / None, the DEVICE picker only. A
 * device sits under the heading of its own area, the ancestors as secondary
 * text; an ancestor's group selects the whole subtree. An area read that has
 * not ANSWERED never produces a "No area" group (D315): Area mode then groups
 * by location and says why.
 */
describe('group by — area, location, none', () => {
  const AREAS: readonly Area[] = [
    { id: 'casa', name: 'Casa', parentId: null },
    { id: 'terra', name: 'Piano terra', parentId: 'casa' },
    { id: 'cucina', name: 'Cucina', parentId: 'terra' },
    { id: 'sala', name: 'Sala', parentId: 'terra' },
    { id: 'primo', name: 'Primo piano', parentId: 'casa' },
    { id: 'garage', name: 'Garage', parentId: null },
  ]
  const READ: PickerAreasRead = {
    state: 'answered',
    areas: AREAS,
    includes: (id) => areaIncludes(AREAS, id),
    path: (id) => areaPath(AREAS, id),
  }
  const HOUSE: readonly PickerDevice[] = [
    { id: 1, name: 'Forno', type: 'switch', location: 'Cucina', areaId: 'cucina' },
    { id: 2, name: 'Luce sala', type: 'light', location: 'Sala', areaId: 'sala' },
    { id: 3, name: 'Termostato', type: 'sensor', areaId: 'casa' },
    { id: 4, name: 'Porta', type: 'lock', areaId: 'garage' },
    { id: 5, name: 'Giardino', type: 'camera', areaId: null },
    { id: 6, name: 'Orfano', type: 'camera', areaId: 'deleted-area' },
    { id: 7, name: 'Luce primo', type: 'light', areaId: 'primo' },
  ]

  function titles(groups: ReturnType<typeof groupPickerDevicesBy>['groups']): readonly string[] {
    return groups.map((g) => {
      const h = g.heading
      if (h === undefined) return '?'
      if (h.kind === 'area' || h.kind === 'location') return `${h.kind}:${h.label}`
      return h.kind
    })
  }

  it('the default is Area, and anything unreadable — a retired "zone" included — parses back to it', () => {
    expect(PICKER_DEFAULT_GROUP_BY).toBe('area')
    expect(PICKER_GROUP_BY_MODES).toEqual(['area', 'location', 'none'])
    expect(parsePickerGroupBy('location')).toBe('location')
    expect(parsePickerGroupBy('none')).toBe('none')
    expect(parsePickerGroupBy('zone')).toBe('area')
    expect(parsePickerGroupBy('type')).toBe('area')
    expect(parsePickerGroupBy(null)).toBe('area')
    expect(parsePickerGroupBy(undefined)).toBe('area')
  })

  it('a device of Cucina sits under "Cucina" with "Casa › Piano terra" as secondary text', () => {
    const grouping = groupPickerDevicesBy(HOUSE, [], 'area', READ)
    const cucina = grouping.groups.find((g) => g.key === 'a:cucina')
    expect(cucina?.heading).toEqual({ kind: 'area', label: 'Cucina', path: 'Casa › Piano terra' })
    expect(cucina?.devices.map((d) => d.id)).toEqual([1])
    const casa = grouping.groups.find((g) => g.key === 'a:casa')
    expect(casa?.heading).toEqual({ kind: 'area', label: 'Casa', path: null })
  })

  it('Area: tree order, ancestors of a listed device get a heading, then "No area"', () => {
    const grouping = groupPickerDevicesBy(HOUSE, [2], 'area', READ)
    expect(grouping.groupBy).toBe('area')
    expect(grouping.fallback).toBeNull()
    expect(titles(grouping.groups)).toEqual([
      'area:Casa',
      'area:Piano terra',
      'area:Cucina',
      'area:Sala',
      'area:Primo piano',
      'area:Garage',
      'no-area',
    ])
    // A group draws only the devices directly in it; an unknown area id and a null one are "No area".
    expect(grouping.groups.map((g) => g.devices.map((d) => d.id))).toEqual([
      [3],
      [],
      [1],
      [2],
      [7],
      [4],
      [5, 6],
    ])
    const keys = grouping.groups.map((g) => g.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('selecting the group "Casa" selects every descendant device — and clearing removes them', () => {
    const grouping = groupPickerDevicesBy(HOUSE, [], 'area', READ)
    const casa = grouping.groups.find((g) => g.key === 'a:casa')!
    expect(selectPickerGroup([4], casa).sort()).toEqual([1, 2, 3, 4, 7])
    expect(clearPickerGroup([1, 2, 3, 4, 7], casa)).toEqual([4])
    const terra = grouping.groups.find((g) => g.key === 'a:terra')!
    expect(selectPickerGroup([], terra).sort()).toEqual([1, 2])
    const picked = groupPickerDevicesBy(HOUSE, [1, 7], 'area', READ)
    expect(picked.groups.find((g) => g.key === 'a:casa')?.selectedCount).toBe(2)
    expect(picked.groups.find((g) => g.key === 'a:terra')?.selectedCount).toBe(1)
  })

  it('a group acts only on the devices the current list shows', () => {
    const grouping = groupPickerDevicesBy(
      HOUSE.filter((d) => d.id !== 2),
      [],
      'area',
      READ,
    )
    const casa = grouping.groups.find((g) => g.key === 'a:casa')!
    expect(selectPickerGroup([], casa).sort()).toEqual([1, 3, 7])
  })

  it('Location: one group per location (folded, by label), then "No location"', () => {
    const grouping = groupPickerDevicesBy(
      [...HOUSE, { id: 8, name: 'Altra cucina', type: 'light', location: ' cucina ' }],
      [],
      'location',
      READ,
    )
    expect(grouping.groupBy).toBe('location')
    expect(grouping.fallback).toBeNull()
    expect(titles(grouping.groups)).toEqual(['location:cucina', 'location:Sala', 'no-location'])
    expect(grouping.groups[0]!.devices.map((d) => d.id)).toEqual([8, 1])
  })

  it('None: one flat list by name, then id — no group to act on', () => {
    const grouping = groupPickerDevicesBy(HOUSE, [], 'none', READ)
    expect(grouping.flat).toBe(true)
    expect(grouping.groups).toHaveLength(1)
    expect(grouping.groups[0]!.devices.map((d) => d.id)).toEqual([1, 5, 7, 2, 6, 4, 3])
    const rows = flattenPickerGrouping(grouping, [], NO_TOGGLES, false)
    expect(rows.every((row) => row.kind === 'device')).toBe(true)
    expect(rows).toHaveLength(7)
  })

  it('a PENDING area read groups by location and flags it — never "No area"', () => {
    const grouping = groupPickerDevicesBy(HOUSE, [], 'area', { state: 'pending' })
    expect(grouping.groupBy).toBe('location')
    expect(grouping.fallback).toBe('pending')
    expect(titles(grouping.groups)).not.toContain('no-area')
  })

  it('a FAILED area read groups by location and flags it — never "No area"', () => {
    const grouping = groupPickerDevicesBy(HOUSE, [], 'area', { state: 'failed' })
    expect(grouping.groupBy).toBe('location')
    expect(grouping.fallback).toBe('failed')
    expect(titles(grouping.groups)).not.toContain('no-area')
  })

  it('an ANSWERED empty area list is a real answer: every device is in "No area"', () => {
    const grouping = groupPickerDevicesBy(HOUSE, [], 'area', PICKER_NO_AREAS)
    expect(grouping.fallback).toBeNull()
    expect(titles(grouping.groups)).toEqual(['no-area'])
  })

  it('Location and None ignore the area read entirely — no fallback note', () => {
    expect(groupPickerDevicesBy(HOUSE, [], 'location', { state: 'failed' }).fallback).toBeNull()
    expect(groupPickerDevicesBy(HOUSE, [], 'none', { state: 'pending' }).fallback).toBeNull()
  })

  it("the row's second line carries the TYPE, and the room only where the header does not", () => {
    const forno = HOUSE[0]!
    expect(pickerRowFacts(forno, 'area')).toEqual({ location: null, type: 'switch' })
    expect(pickerRowFacts(forno, 'location')).toEqual({ location: null, type: 'switch' })
    expect(pickerRowFacts(forno, 'none')).toEqual({ location: 'Cucina', type: 'switch' })
    expect(pickerRowFacts({ id: 9, name: 'X', location: ' ' }, 'none')).toEqual({
      location: null,
      type: null,
    })
  })
})

describe('filters: type, area, location, reset (D697)', () => {
  const AREAS: readonly Area[] = [
    { id: 'casa', name: 'Casa', parentId: null },
    { id: 'cucina', name: 'Cucina', parentId: 'casa' },
    { id: 'garage', name: 'Garage', parentId: null },
  ]
  const answered: PickerAreasRead = {
    state: 'answered',
    areas: AREAS,
    includes: (id) => areaIncludes(AREAS, id),
    path: (id) => areaPath(AREAS, id),
  }
  const items: readonly PickerDevice[] = [
    { id: 1, name: 'Porch', type: 'sensor', location: 'Sala', areaId: 'casa' },
    { id: 2, name: 'Garage', type: 'cover', location: 'Garage', areaId: 'garage' },
    { id: 3, name: 'Porta', type: 'lock', location: ' sala ', areaId: 'cucina' },
    { id: 4, name: 'Misc' },
  ]

  it('lists every type the list holds, "(none)" last, with counts', () => {
    expect(pickerFacetOptions(items, 'type', [], answered)).toEqual([
      { key: 'cover', label: 'cover', count: 1 },
      { key: 'lock', label: 'lock', count: 1 },
      { key: 'sensor', label: 'sensor', count: 1 },
      { key: PICKER_NONE_KEY, label: null, count: 1 },
    ])
  })
  it('folds locations and keeps a chosen key the list no longer holds, at count 0', () => {
    const options = pickerFacetOptions(items, 'location', ['cantina'], answered)
    expect(options.find((o) => o.key === 'sala')).toEqual({ key: 'sala', label: 'Sala', count: 2 })
    expect(options.find((o) => o.key === 'cantina')).toEqual({
      key: 'cantina',
      label: 'cantina',
      count: 0,
    })
  })
  it('offers areas only from an ANSWERED read; a parent counts every device under it', () => {
    expect(pickerFacetOptions(items, 'area', [], { state: 'pending' })).toEqual([])
    expect(
      pickerFacetOptions(items, 'area', [], answered).map((o) => [o.key, o.label, o.count]),
    ).toEqual([
      ['casa', 'Casa', 2],
      ['cucina', 'Cucina', 1],
      ['garage', 'Garage', 1],
      [PICKER_NONE_KEY, null, 1],
    ])
  })
  it('offers an ancestor area with no device of its own, counting those below it', () => {
    const below: readonly PickerDevice[] = [{ id: 3, name: 'Porta', areaId: 'cucina' }]
    expect(pickerFacetOptions(below, 'area', [], answered).map((o) => [o.key, o.count])).toEqual([
      ['casa', 1],
      ['cucina', 1],
    ])
  })
  it('chains search, type, area and location; nothing chosen keeps the list itself', () => {
    expect(applyPickerFilters(items, PICKER_NO_FILTERS, answered)).toBe(items)
    const byType = { ...PICKER_NO_FILTERS, types: ['cover', PICKER_NONE_KEY] }
    expect(applyPickerFilters(items, byType, answered).map((d) => d.id)).toEqual([2, 4])
    const byLocation = { ...PICKER_NO_FILTERS, locations: ['garage'] }
    expect(applyPickerFilters(items, byLocation, answered).map((d) => d.id)).toEqual([2])
  })
  it('a chosen area keeps its sub-areas\' devices; "(none)" keeps the unplaced', () => {
    const byCasa = { ...PICKER_NO_FILTERS, areas: ['casa'] }
    expect(applyPickerFilters(items, byCasa, answered).map((d) => d.id)).toEqual([1, 3])
    const byCucina = { ...PICKER_NO_FILTERS, areas: ['cucina', PICKER_NONE_KEY] }
    expect(applyPickerFilters(items, byCucina, answered).map((d) => d.id)).toEqual([3, 4])
  })
  it('suspends an area filter while the areas read has not answered (D315)', () => {
    const byArea = { ...PICKER_NO_FILTERS, areas: ['casa'] }
    expect(applyPickerFilters(items, byArea, { state: 'failed' })).toBe(items)
    expect(pickerAreaFilterSuspended(byArea, { state: 'failed' })).toBe(true)
    expect(pickerAreaFilterSuspended(byArea, answered)).toBe(false)
  })
  it('toggles a key, says when filters are active, and Reset clears them all', () => {
    expect(togglePickerKey(['lock'], 'lock')).toEqual([])
    expect(togglePickerKey([], 'lock')).toEqual(['lock'])
    expect(pickerFiltersActive(PICKER_NO_FILTERS)).toBe(false)
    expect(pickerFiltersActive({ ...PICKER_NO_FILTERS, locations: ['sala'] })).toBe(true)
    expect(pickerFiltersActive({ ...PICKER_NO_FILTERS, areas: ['casa'] })).toBe(true)
    expect(pickerFiltersActive({ ...PICKER_NO_FILTERS, query: ' x ' })).toBe(true)
    expect(resetPickerFilters()).toEqual(PICKER_NO_FILTERS)
  })
  it('counts selected LISTED ids the filters hide; an off-list id (9) is a chip, not hidden', () => {
    const visible = applyPickerFilters(items, { ...PICKER_NO_FILTERS, types: ['sensor'] }, answered)
    expect(pickerHiddenSelectedCount([1, 2, 9], items, visible)).toBe(1)
  })
  it('draws a dropdown only when it can narrow, or a key is chosen', () => {
    const one = pickerFacetOptions([{ id: 1, name: 'a', type: 'lock' }], 'type', [], answered)
    expect(pickerFacetFilterShown(one, [])).toBe(false)
    expect(pickerFacetFilterShown(one, ['lock'])).toBe(true)
  })
})
