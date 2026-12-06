/**
 * The Areas page's pure half: the tree flattened into rows, what a parent picker
 * may offer, and what a delete moves. Descendants come only from `areaIncludes`
 * and `wouldCreateCycle` in `@dominevo/types`: the page never walks the tree itself
 * to decide inclusion.
 */
import { type Area, areaPath, wouldCreateCycle } from '@dominevo/types'
import type { TFunction } from 'i18next'

export interface AreaRow {
  readonly area: Area
  readonly depth: number
  readonly hasChildren: boolean
  /** Devices assigned directly to this area (not its descendants). */
  readonly deviceCount: number
}

export interface DeviceAreaRef {
  readonly areaId?: string | null
}

const byOrderThenName = (a: Area, b: Area): number =>
  (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
  a.name.localeCompare(b.name)

/** Depth-first rows, siblings by `order` then name; a collapsed area hides its descendants. */
export function areaRows(
  areas: readonly Area[],
  devices: readonly DeviceAreaRef[],
  collapsed: ReadonlySet<string>,
): readonly AreaRow[] {
  const children = new Map<string | null, Area[]>()
  const ids = new Set(areas.map((a) => a.id))
  for (const area of areas) {
    // A parent that does not exist makes the area a root: it must stay reachable.
    const key = area.parentId !== null && ids.has(area.parentId) ? area.parentId : null
    children.set(key, [...(children.get(key) ?? []), area])
  }
  const counts = new Map<string, number>()
  for (const device of devices) {
    if (device.areaId) counts.set(device.areaId, (counts.get(device.areaId) ?? 0) + 1)
  }
  const rows: AreaRow[] = []
  const seen = new Set<string>()
  const walk = (parent: string | null, depth: number): void => {
    for (const area of [...(children.get(parent) ?? [])].sort(byOrderThenName)) {
      if (seen.has(area.id)) continue
      seen.add(area.id)
      const kids = children.get(area.id) ?? []
      rows.push({
        area,
        depth,
        hasChildren: kids.length > 0,
        deviceCount: counts.get(area.id) ?? 0,
      })
      if (!collapsed.has(area.id)) walk(area.id, depth + 1)
    }
  }
  walk(null, 0)
  return rows
}

export interface ParentChoice {
  readonly value: string
  readonly label: string
}

/** The areas `areaId` may sit under: everything except itself and its descendants. */
export function parentChoices(
  areas: readonly Area[],
  areaId: string | null,
): readonly ParentChoice[] {
  return areas
    .filter((a) => areaId === null || !wouldCreateCycle(areas, areaId, a.id))
    .map((a) => ({
      value: a.id,
      label: areaPath(areas, a.id)
        .map((p) => p.name)
        .join(' / '),
    }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

export interface AreaDeleteImpact {
  /** Direct child areas that move to the parent. */
  readonly areas: number
  /** Devices assigned directly to the area. */
  readonly devices: number
  /** Where they go; `null` = top level (children become roots, devices unassigned). */
  readonly parentName: string | null
}

export function areaDeleteImpact(
  areas: readonly Area[],
  devices: readonly DeviceAreaRef[],
  areaId: string,
): AreaDeleteImpact {
  const target = areas.find((a) => a.id === areaId)
  const parent = target?.parentId ? areas.find((a) => a.id === target.parentId) : undefined
  return {
    areas: areas.filter((a) => a.parentId === areaId).length,
    devices: devices.filter((d) => d.areaId === areaId).length,
    parentName: parent?.name ?? null,
  }
}

export function areaDeleteMessage(t: TFunction, name: string, impact: AreaDeleteImpact): string {
  const counts = t('areas.delete.counts', {
    defaultValue: 'Its {{areas}} and {{devices}}',
    areas: t('areas.delete.areaCount', { count: impact.areas, defaultValue: '{{count}} areas' }),
    devices: t('areas.delete.deviceCount', {
      count: impact.devices,
      defaultValue: '{{count}} devices',
    }),
  })
  return impact.parentName === null
    ? t('areas.delete.toTop', {
        defaultValue:
          'Delete “{{name}}”? {{counts}} move to the top level: its areas become top-level areas and its devices become unassigned.',
        name,
        counts,
      })
    : t('areas.delete.toParent', {
        defaultValue: 'Delete “{{name}}”? {{counts}} move to “{{parent}}”.',
        name,
        counts,
        parent: impact.parentName,
      })
}
