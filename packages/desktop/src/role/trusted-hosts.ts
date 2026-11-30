/**
 * The bundled viewer's certificate pins: ONE root-CA fingerprint per HOSTNAME.
 *
 * The pre-bundle viewer kept a pin per hub origin (`hub-pin-store.ts`), because
 * each hub had its own session partition. The bundled viewer has one session
 * for every hub it talks to, and a hub is reached on several ports and
 * schemes (the https listener and its http twin, a tunnel), so the unit a
 * pin guards is the host the certificate was issued for. D227 makes a hub's
 * local root stable across address drift, so the pin follows the hostname.
 *
 * Pure: a plain JSON record the caller reads out of `electron-store` and
 * writes back. No credentials: a pin is the SHA-256 fingerprint of a root the
 * operator confirmed in the shell's own dialog.
 */
import type { HubRecord } from './hub-pin-store'

export interface TrustedHosts {
  /** Lower-case hostname -> issuer fingerprint the operator confirmed. */
  readonly pins: Readonly<Record<string, string>>
}

export const EMPTY_TRUSTED_HOSTS: TrustedHosts = { pins: {} }

/** The lower-case hostname of an absolute URL or origin, or null. */
export function hostnameOf(url: string): string | null {
  try {
    const hostname = new URL(url).hostname.toLowerCase()
    return hostname === '' ? null : hostname
  } catch {
    return null
  }
}

export function pinForHost(record: TrustedHosts, hostname: string): string | null {
  return record.pins[hostname.toLowerCase()] ?? null
}

export function withHostPin(
  record: TrustedHosts,
  hostname: string,
  fingerprint: string,
): TrustedHosts {
  return { pins: { ...record.pins, [hostname.toLowerCase()]: fingerprint } }
}

export function withoutHostPin(record: TrustedHosts, hostname: string): TrustedHosts {
  const { [hostname.toLowerCase()]: _dropped, ...rest } = record.pins
  return { pins: rest }
}

export interface ViewerMigration {
  /** The record to persist: what was held, plus the legacy pins re-keyed. */
  readonly trusted: TrustedHosts
  /** The legacy hub origins, the active one first — the picker's prefill. */
  readonly origins: readonly string[]
  /** Hostnames whose legacy hubs carried different pins; the first one won. */
  readonly conflicts: readonly string[]
}

/**
 * The one-shot migration out of `store.viewerHubs`. A pin already held for a
 * hostname is never overwritten, and a hostname the legacy hubs disagree on
 * keeps the first pin (active hub first) and is reported, so the shell can log
 * it — the next contact with that host then either matches or asks again.
 */
export function migrateViewerHubs(legacy: HubRecord, held: TrustedHosts): ViewerMigration {
  const ordered = [
    ...legacy.hubs.filter((hub) => hub.id === legacy.activeHubId),
    ...legacy.hubs.filter((hub) => hub.id !== legacy.activeHubId),
  ]
  let trusted = held
  const migrated = new Map<string, string>()
  const conflicts: string[] = []
  for (const hub of ordered) {
    const pin = hub.pinnedIssuerFingerprint
    const hostname = hostnameOf(hub.origin)
    if (pin === null || hostname === null) continue
    const firstSeen = migrated.get(hostname)
    if (firstSeen !== undefined) {
      if (firstSeen !== pin && !conflicts.includes(hostname)) conflicts.push(hostname)
      continue
    }
    migrated.set(hostname, pin)
    if (pinForHost(trusted, hostname) === null) trusted = withHostPin(trusted, hostname, pin)
  }
  return { trusted, origins: ordered.map((hub) => hub.origin), conflicts }
}
