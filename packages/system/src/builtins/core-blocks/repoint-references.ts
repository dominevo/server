/**
 * Pure re-pointing of the device references a core block stores outside its
 * generated trigger code (planning#1204): a composition's source and target
 * refs (a Customize link — the lock's door sensor, a power source, a follow
 * switch — is one of them, stored inside the composition), and the device ids
 * of an internal action's steps.
 *
 * A composition names a device by `{addonId, stableId}`, never by numeric id,
 * so it is re-pointed with the target's identity. A composition carrying a
 * hand-written `code` source cannot be read for device names: it is never
 * rewritten (the operator re-points it by hand).
 */
import {
  type Composition,
  CompositionSchema,
  type CompositionSourceRef,
  compositionSourceKey,
} from '@dominevo/types'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isRef(value: unknown): value is CompositionSourceRef {
  return (
    isRecord(value) && typeof value['addonId'] === 'string' && typeof value['stableId'] === 'string'
  )
}

interface Walk {
  readonly value: unknown
  readonly changed: boolean
  readonly code: boolean
}

function walkRefs(node: unknown, from: string, to: CompositionSourceRef): Walk {
  if (Array.isArray(node)) {
    const parts = node.map((item) => walkRefs(item, from, to))
    return {
      value: parts.map((p) => p.value),
      changed: parts.some((p) => p.changed),
      code: parts.some((p) => p.code),
    }
  }
  if (!isRecord(node)) return { value: node, changed: false, code: false }
  if (isRef(node) && compositionSourceKey(node) === from) {
    return {
      value: { ...node, addonId: to.addonId, stableId: to.stableId },
      changed: true,
      code: false,
    }
  }
  let changed = false
  let code = Reflect.get(node, 'kind') === 'code' && typeof Reflect.get(node, 'code') === 'string'
  const out: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(node)) {
    const walked = walkRefs(child, from, to)
    out[key] = walked.value
    changed = changed || walked.changed
    code = code || walked.code
  }
  return { value: out, changed, code }
}

export type CompositionRepointFate =
  | { readonly kind: 'untouched' }
  | { readonly kind: 'hand-written' }
  | { readonly kind: 'unreadable'; readonly reason: string }
  | { readonly kind: 'rewrite'; readonly composition: Composition }

/** What re-pointing `from` to `to` does to one stored composition. */
export function compositionRepointFate(
  composition: Composition,
  from: CompositionSourceRef,
  to: CompositionSourceRef,
): CompositionRepointFate {
  const walked = walkRefs(composition, compositionSourceKey(from), to)
  if (!walked.changed) return { kind: 'untouched' }
  if (walked.code) return { kind: 'hand-written' }
  const parsed = CompositionSchema.safeParse(walked.value)
  if (!parsed.success) {
    return { kind: 'unreadable', reason: parsed.error.issues[0]?.message ?? 'does not parse' }
  }
  return { kind: 'rewrite', composition: parsed.data }
}

interface IdWalk {
  readonly value: unknown
  readonly changed: boolean
}

/**
 * Re-point the numeric device ids an action's steps name: a `devices` target's
 * `ids` (deduplicated, so a list that already held `to` does not repeat it) and
 * a notification button's `deviceId`. Everything else is carried through.
 */
export function repointStepDeviceIds(node: unknown, from: number, to: number): IdWalk {
  if (Array.isArray(node)) {
    const parts = node.map((item) => repointStepDeviceIds(item, from, to))
    return { value: parts.map((p) => p.value), changed: parts.some((p) => p.changed) }
  }
  if (!isRecord(node)) return { value: node, changed: false }
  const out: Record<string, unknown> = {}
  let changed = false
  for (const [key, child] of Object.entries(node)) {
    const walked = repointStepDeviceIds(child, from, to)
    out[key] = walked.value
    changed = changed || walked.changed
  }
  const ids = node['ids']
  if (node['kind'] === 'devices' && Array.isArray(ids) && ids.includes(from)) {
    out['ids'] = [...new Set(ids.map((id) => (id === from ? to : id)))]
    changed = true
  }
  if (
    node['deviceId'] === from &&
    typeof node['label'] === 'string' &&
    typeof node['actionId'] === 'string'
  ) {
    out['deviceId'] = to
    changed = true
  }
  return { value: out, changed }
}
