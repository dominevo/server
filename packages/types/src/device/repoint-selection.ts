/**
 * Which references a SELECTIVE re-point moves (planning#1462).
 *
 * A fold records what it moved off the folded child. Going back moves exactly those, and nothing
 * else the parent holds. The record names a reference as its owner reported it at fold time, so an
 * id built from the device carries the CHILD's id (`<instance>:<child>`, `links:<child>`), while the
 * owner now holds it under the parent's. The two are compared with that last segment made neutral.
 *
 * An owner that honours `only` says so (`selected: true` in its answer). One that does not is an
 * older build that would move everything: the caller must see that in the dry run and never write.
 */
import type {
  DeviceRepointInput,
  DeviceRepointResult,
} from '../capabilities/device-removal-hook.cap.js'

/** What identifies one reference across owners. */
export interface RepointReferenceKey {
  readonly owner: string
  readonly kind: string
  readonly refId: string
}

/** Does a run move this reference? */
export type RepointSelector = (ref: RepointReferenceKey) => boolean

const OWN_DEVICE = '*'

function neutralRefId(refId: string, deviceId: number): string {
  const cut = refId.lastIndexOf(':') + 1
  return refId.slice(cut) === String(deviceId) ? `${refId.slice(0, cut)}${OWN_DEVICE}` : refId
}

function keyOf(ref: RepointReferenceKey, refId: string): string {
  return JSON.stringify([ref.owner, ref.kind, refId])
}

/** Is `a`, reported for device `aDevice`, the same reference as `b`, reported for device `bDevice`? */
export function sameReference(
  a: RepointReferenceKey,
  aDevice: number,
  b: RepointReferenceKey,
  bDevice: number,
): boolean {
  if (keyOf(a, a.refId) === keyOf(b, b.refId)) return true
  return keyOf(a, neutralRefId(a.refId, aDevice)) === keyOf(b, neutralRefId(b.refId, bDevice))
}

/** Does this run move the reference? Without `only`, every reference moves. */
export function repointSelector(
  input: Pick<DeviceRepointInput, 'fromDeviceId' | 'only'>,
): RepointSelector {
  const only = input.only
  if (only === undefined) return () => true
  const raw = new Set(only.refs.map((ref) => keyOf(ref, ref.refId)))
  const neutral = new Set(
    only.refs.map((ref) => keyOf(ref, neutralRefId(ref.refId, only.recordedFor))),
  )
  return (ref) =>
    raw.has(keyOf(ref, ref.refId)) ||
    neutral.has(keyOf(ref, neutralRefId(ref.refId, input.fromDeviceId)))
}

/** The part of an owner's answer that says it honoured `only`; empty for a plain re-point. */
export function selectionEcho(
  input: Pick<DeviceRepointInput, 'only'>,
): Pick<DeviceRepointResult, 'selected'> {
  return input.only === undefined ? {} : { selected: true }
}
