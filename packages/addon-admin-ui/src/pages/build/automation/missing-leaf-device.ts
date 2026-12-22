/**
 * What the "device no longer exists" marker does to ONE `when` leaf. The walker
 * that finds device ids is the shared one in `@dominevo/types`; this only shapes
 * its result back into a leaf the editor can hold.
 */
import {
  type AutomationLeaf,
  AutomationWhenSchema,
  deviceIdsNamedIn,
  isLeaf,
  leafDeviceIdField,
  repointDeviceIds,
} from '@dominevo/types'

/** The leaf with `from` replaced by `to`, or null when the result is no longer a valid leaf. */
export function leafWithDeviceReplaced(
  leaf: AutomationLeaf,
  from: number,
  to: number,
): AutomationLeaf | null {
  const parsed = AutomationWhenSchema.safeParse(repointDeviceIds(leaf, from, to).value)
  return parsed.success && isLeaf(parsed.data) ? parsed.data : null
}

/**
 * The leaf without `deviceId`, when the leaf watches several devices and keeps
 * at least one; null when removing it leaves the leaf with no device (the whole
 * row goes instead).
 */
export function leafWithDeviceRemoved(
  leaf: AutomationLeaf,
  deviceId: number,
): AutomationLeaf | null {
  if (leafDeviceIdField(leaf.kind) !== 'deviceIds') return null
  const left = deviceIdsNamedIn(leaf).filter((id) => id !== deviceId)
  if (left.length === 0) return null
  const parsed = AutomationWhenSchema.safeParse({ ...leaf, deviceIds: left })
  return parsed.success && isLeaf(parsed.data) ? parsed.data : null
}

export function leafDeviceIds(leaf: AutomationLeaf): readonly number[] {
  return deviceIdsNamedIn(leaf)
}
