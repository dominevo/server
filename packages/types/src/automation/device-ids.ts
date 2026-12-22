/**
 * The numeric device ids an automation-shaped value names, found and re-pointed
 * by ONE walker (planning#1464): an action's steps, a scheduler's points and
 * conditions, a recipe's `when` tree and steps, the entries a template value
 * carries verbatim.
 *
 * Where a device id sits is decided by the shape, never by a number's value:
 * a `devices` target's `ids`, a `when` leaf's own device field
 * (`LEAF_DEVICE_ID_FIELD`, exhaustive over the leaf kinds) and a notification
 * button's `deviceId`. A device named by stable identity (an expression
 * binding) or by free text (a `code` step) is not a numeric reference and is
 * not seen here.
 */
import { leafDeviceIdField } from './when.js'

export interface DeviceIdWalk {
  readonly value: unknown
  /** True when `map` returned a different id for at least one reference. */
  readonly changed: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** The list with `map` applied to its numbers; a list that moved keeps one entry per device. */
function mapIdList(ids: readonly unknown[], map: (id: number) => number): DeviceIdWalk {
  const mapped = ids.map((id) => (typeof id === 'number' ? map(id) : id))
  const changed = mapped.some((id, index) => id !== ids[index])
  return { value: changed ? [...new Set(mapped)] : ids, changed }
}

/**
 * `node` with every numeric device reference passed through `map`. A node whose
 * references all map to themselves comes back `changed: false`, so the same walk
 * answers "does it name this device" (see {@link namesDeviceId}).
 */
export function mapDeviceIds(node: unknown, map: (id: number) => number): DeviceIdWalk {
  if (Array.isArray(node)) {
    const parts = node.map((item) => mapDeviceIds(item, map))
    return { value: parts.map((p) => p.value), changed: parts.some((p) => p.changed) }
  }
  if (!isRecord(node)) return { value: node, changed: false }
  const out: Record<string, unknown> = {}
  let changed = false
  for (const [key, child] of Object.entries(node)) {
    const walked = mapDeviceIds(child, map)
    out[key] = walked.value
    changed = changed || walked.changed
  }
  const ids = node['ids']
  if (node['kind'] === 'devices' && Array.isArray(ids)) {
    const mapped = mapIdList(ids, map)
    out['ids'] = mapped.value
    changed = changed || mapped.changed
  }
  const field = leafDeviceIdField(node['kind'])
  const named = field === null ? undefined : node[field]
  if (field === 'deviceId' && typeof named === 'number') {
    const to = map(named)
    out['deviceId'] = to
    changed = changed || to !== named
  }
  if (field === 'deviceIds' && Array.isArray(named)) {
    const mapped = mapIdList(named, map)
    out['deviceIds'] = mapped.value
    changed = changed || mapped.changed
  }
  const button = node['deviceId']
  if (
    field === null &&
    typeof button === 'number' &&
    typeof node['label'] === 'string' &&
    typeof node['actionId'] === 'string'
  ) {
    const to = map(button)
    out['deviceId'] = to
    changed = changed || to !== button
  }
  return { value: out, changed }
}

/** `node` with `from` replaced by `to` everywhere it names a device. */
export function repointDeviceIds(node: unknown, from: number, to: number): DeviceIdWalk {
  return mapDeviceIds(node, (id) => (id === from ? to : id))
}

/** Every device id `node` names, each once, in order of appearance. */
export function deviceIdsNamedIn(node: unknown): readonly number[] {
  const seen = new Set<number>()
  mapDeviceIds(node, (id) => {
    seen.add(id)
    return id
  })
  return [...seen]
}

export function namesDeviceId(node: unknown, deviceId: number): boolean {
  return deviceIdsNamedIn(node).includes(deviceId)
}

/** What deleting a device does to the step lists inside a value. */
export interface StepsRemoval {
  readonly value: unknown
  /** The device id was taken out of at least one command target that names other devices too. */
  readonly narrowed: number
  /** Command steps whose target named only the deleted device: they are gone. */
  readonly removedSteps: number
  /** A step that cannot go (its `else` branch still acts on other devices) keeps naming the device. */
  readonly keptSteps: number
}

/**
 * `node` with a deleted device taken out of every command target that names it
 * (the same `devices` target `mapDeviceIds` reads). A command left with no device is removed
 * from the list it sits in; one whose `else` list still acts is kept as it is, so a guard's
 * other side is never lost. A `when` leaf is NOT touched: removing it would change WHEN a rule
 * runs, so the caller reports it (`namesDeviceId` on the result).
 */
export function removeDeviceFromSteps(node: unknown, deviceId: number): StepsRemoval {
  let narrowed = 0
  let removedSteps = 0
  let keptSteps = 0
  const visit = (value: unknown): { readonly value: unknown; readonly gone: boolean } => {
    if (Array.isArray(value)) {
      const kept: unknown[] = []
      for (const item of value) {
        const walked = visit(item)
        if (!walked.gone) kept.push(walked.value)
      }
      return { value: kept, gone: false }
    }
    if (!isRecord(value)) return { value, gone: false }
    const out: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(value)) out[key] = visit(child).value
    const target = value['target']
    if (value['kind'] !== 'command' || !isRecord(target) || target['kind'] !== 'devices') {
      return { value: out, gone: false }
    }
    const ids = target['ids']
    if (!Array.isArray(ids) || !ids.includes(deviceId)) return { value: out, gone: false }
    const left = ids.filter((id) => id !== deviceId)
    if (left.length > 0) {
      narrowed += 1
      return { value: { ...out, target: { ...target, ids: left } }, gone: false }
    }
    const elseSteps = value['else']
    if (Array.isArray(elseSteps) && elseSteps.length > 0) {
      keptSteps += 1
      return { value, gone: false }
    }
    removedSteps += 1
    return { value, gone: true }
  }
  const walked = visit(node)
  return { value: walked.value, narrowed, removedSteps, keptSteps }
}
