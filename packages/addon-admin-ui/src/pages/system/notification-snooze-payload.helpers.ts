/**
 * Payload-filtered snoozes (planning#859): what an addon-event history row offers to
 * silence, and which keys the snooze dialog may filter on.
 *
 * Both read the kind's DECLARED payload schema (`nodes.listAddonEventKinds`), so a
 * key an addon never declared — or one the event carries as a non-scalar — is never
 * offered, and the server's bounds (`NC_SNOOZE_PAYLOAD_*`) are respected here.
 */

import {
  type ListedAddonEventKind,
  NC_SNOOZE_PAYLOAD_KEY_MAX,
  NC_SNOOZE_PAYLOAD_VALUE_MAX,
  type NcHistorySubject,
} from '@dominevo/types'

export interface SnoozablePayloadEntry {
  readonly key: string
  readonly value: string
}

function isScalar(v: unknown): v is string | number | boolean {
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
}

function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

/** The qualified kind id (`<addonId>/<kind>`) an addon-event history row carries. */
export function addonEventKindIdOf(subject: NcHistorySubject): string | undefined {
  const se = subject.systemEvent
  if (se === undefined || se.kind !== 'addon-event') return undefined
  const prefix = 'addon-event:'
  return se.subject.startsWith(prefix) ? se.subject.slice(prefix.length) : undefined
}

/**
 * The keys the given kinds declare in their payload schema. An EMPTY `kindIds` means
 * "no kind restriction" (a rule that listens to every addon event), so the union of
 * every listed kind's keys is offered.
 */
export function declaredPayloadKeys(
  kinds: readonly ListedAddonEventKind[],
  kindIds: readonly string[],
): readonly string[] {
  const keys = new Set<string>()
  for (const kind of kinds) {
    if (kindIds.length > 0 && !kindIds.includes(kind.id)) continue
    for (const key of Object.keys(kind.payload.properties)) keys.add(key)
  }
  return [...keys].sort()
}

/**
 * The payload pairs of an addon-event row that a snooze may filter on: declared,
 * scalar, within the server's bounds. Empty for any other row.
 */
export function snoozablePayload(
  subject: NcHistorySubject,
  kinds: readonly ListedAddonEventKind[],
): readonly SnoozablePayloadEntry[] {
  const id = addonEventKindIdOf(subject)
  const payload = subject.systemEvent?.data['payload']
  if (id === undefined || !isRecord(payload)) return []
  const declared = new Set(declaredPayloadKeys(kinds, [id]))
  const out: SnoozablePayloadEntry[] = []
  for (const [key, raw] of Object.entries(payload)) {
    if (!declared.has(key) || !isScalar(raw)) continue
    const value = String(raw)
    if (value.length === 0) continue
    if (key.length > NC_SNOOZE_PAYLOAD_KEY_MAX || value.length > NC_SNOOZE_PAYLOAD_VALUE_MAX) {
      continue
    }
    out.push({ key, value })
  }
  return out
}

/** `series = X, season = 2` — the same words the digest uses. */
export function payloadMatchLabel(match: Readonly<Record<string, string>>): string {
  return Object.entries(match)
    .map(([k, v]) => `${k} = ${v}`)
    .join(', ')
}

/**
 * A key picked with no value is NOT "no filter": sending it would silently widen
 * the window to the whole rule. The Snooze buttons stay disabled while this is true.
 */
export function payloadFilterIncomplete(key: string, value: string): boolean {
  return key !== '' && value.trim() === ''
}

/** The `payloadMatch` to send, or undefined when no key is picked. */
export function payloadMatchFrom(key: string, value: string): Record<string, string> | undefined {
  return key !== '' && value.trim() !== '' ? { [key]: value.trim() } : undefined
}
