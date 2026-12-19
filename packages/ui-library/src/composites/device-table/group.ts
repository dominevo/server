/**
 * groupTopLevelAndAccessories — pure splitter for the device table's
 * row pipeline.
 *
 * It does NOT decide what nests: the server lists every row with the parent it is listed
 * under (`groupParentId`, `deviceManager.listAll`; planning#1361), the same answer the Watch
 * reads. A row with a `groupParentId` is an accessory of that parent, nested under its
 * chevron; any other row is top-level. A row whose parent is missing from the input list
 * stays top-level — shown once rather than hidden.
 *
 * Pure: no side effects, no React; testable as a unit.
 */
/** The slice of a device row the tree rules read. */
export interface GroupableDevice {
  readonly id: number
  /** Only the ORDER of top-level rows reads it (`orderAdoptedAfterParent`); nesting is `groupParentId`. */
  readonly parentDeviceId?: number | null
  readonly groupParentId?: number | null
  readonly display?: { readonly hidden?: boolean }
}

/**
 * countableDevices — the subset of `devices` counted in the device-list footer
 * "Showing N of **M** devices": the rows the server lists top-level, plus orphans (the parent
 * is not in the input list), so a container's children never inflate the total.
 */
export function countableDevices<T extends GroupableDevice>(devices: readonly T[]): readonly T[] {
  const ids = new Set(devices.map((d) => d.id))
  return devices.filter(
    (d) => d.groupParentId === null || d.groupParentId === undefined || !ids.has(d.groupParentId),
  )
}

export interface GroupedDevices<T extends GroupableDevice = GroupableDevice> {
  readonly topLevel: readonly T[]
  readonly accessoriesByParent: ReadonlyMap<number, readonly T[]>
}

/** Options for `groupTopLevelAndAccessories`. */
export interface GroupDevicesOptions {
  /** Include devices carrying an operator `display.hidden` override. Default
   *  false — hidden devices are omitted from BOTH top-level and accessory
   *  lists. NOTE: distinct from the HA `accessories` cap `hiddenChildIds`
   *  mechanism (container-scoped, provider-persisted) — this is the device-level
   *  `display.hidden` flag. A future "show hidden" toggle flips this one prop. */
  readonly includeHidden?: boolean
}

/**
 * Re-order top-level rows so an ADOPTED device sits immediately after its
 * parent row (a camera adopted by a `Home hub` is a primary row by design,
 * but a primary row whose family is scattered across the table reads as a
 * bug — the operator saw a standalone camera WEDGED between a hub and its
 * two children). Pure and stable: parents/standalone keep their incoming
 * relative order, siblings keep theirs, and a child whose parent is not a
 * top-level row keeps its own position (emitted in the leftover pass —
 * never dropped).
 */
export function orderAdoptedAfterParent<T extends GroupableDevice>(
  rows: readonly T[],
): readonly T[] {
  const topIds = new Set(rows.map((d) => d.id))
  const childrenOf = new Map<number, T[]>()
  const roots: T[] = []
  for (const d of rows) {
    const parentId = d.parentDeviceId
    if (parentId !== null && parentId !== undefined && parentId !== d.id && topIds.has(parentId)) {
      const list = childrenOf.get(parentId)
      if (list) list.push(d)
      else childrenOf.set(parentId, [d])
      continue
    }
    roots.push(d)
  }
  const ordered: T[] = []
  const emitted = new Set<number>()
  const emit = (device: T): void => {
    if (emitted.has(device.id)) return
    emitted.add(device.id)
    ordered.push(device)
    const kids = childrenOf.get(device.id)
    if (kids) for (const kid of kids) emit(kid)
  }
  for (const root of roots) emit(root)
  // Leftovers: children whose parent chain never reached a root (a cycle or
  // a parent filtered upstream). Emit in incoming order rather than dropping.
  for (const d of rows) emit(d)
  return ordered
}

export function groupTopLevelAndAccessories<T extends GroupableDevice>(
  devices: readonly T[],
  options?: GroupDevicesOptions,
): GroupedDevices<T> {
  const includeHidden = options?.includeHidden ?? false
  const ids = new Set(devices.map((d) => d.id))
  const topLevel: T[] = []
  const accessoriesByParent = new Map<number, T[]>()

  for (const d of devices) {
    if (!includeHidden && d.display?.hidden === true) continue
    const parentId = d.groupParentId
    if (parentId === null || parentId === undefined || !ids.has(parentId)) {
      topLevel.push(d)
      continue
    }
    const list = accessoriesByParent.get(parentId)
    if (list) list.push(d)
    else accessoriesByParent.set(parentId, [d])
  }

  return { topLevel: orderAdoptedAfterParent(topLevel), accessoriesByParent }
}
