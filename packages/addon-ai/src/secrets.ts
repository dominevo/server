/**
 * Provider secret discipline (spec §5) — the addon-notifiers `secrets.ts`
 * semantics over the kind's ONE secret field, `providerConfig[secretFieldOf(kind)]`
 * (D893): a stored key NEVER round-trips to a client (redacted to the marker
 * on read), and a write-side merge keeps the stored key when the marker is
 * untouched (or the field is absent), and clears the key on an empty string.
 *
 * The extra headers are the other secrets of a provider, one per header: `header-secrets.ts`.
 *
 * Operates on anything that carries a wire `kind` and a `providerConfig`: a composed profile and a
 * provider record both do (the key lives on the provider, planning#880).
 */
import type { LlmProviderConfig } from '@dominevo/types'
import { secretFieldOf } from './kinds/provider-config.js'

/** Same marker as addon-notifiers/src/secrets.ts — UI contract. */
export const REDACTED_MARKER = '__redacted__'

/** What carries a secret: a wire kind and the bag the secret sits in. */
export interface SecretHolder {
  readonly kind: string
  readonly providerConfig: LlmProviderConfig
}

function isPresentSecret(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/** The holder's secret value, if its kind has one and it is set. */
export function profileSecretOf(holder: SecretHolder): string | undefined {
  const field = secretFieldOf(holder.kind)
  if (field === null) return undefined
  const value = holder.providerConfig[field]
  return isPresentSecret(value) && value !== REDACTED_MARKER ? value : undefined
}

function withSecret<T extends SecretHolder>(holder: T, value: string | undefined): T {
  const field = secretFieldOf(holder.kind)
  if (field === null) return holder
  const { [field]: _drop, ...rest } = holder.providerConfig
  return {
    ...holder,
    providerConfig: value === undefined ? rest : { ...rest, [field]: value },
  }
}

/** Wire-read redaction: a stored key NEVER round-trips to a client (headers: `redactHeaders`). */
export function redactKey<T extends SecretHolder>(holder: T): T {
  const field = secretFieldOf(holder.kind)
  if (field === null || !isPresentSecret(holder.providerConfig[field])) return holder
  return withSecret(holder, REDACTED_MARKER)
}

/** A stored secret shows as set even when its value cannot be read right now. */
export function markSecretSet<T extends SecretHolder>(holder: T): T {
  return secretFieldOf(holder.kind) === null ? holder : withSecret(holder, REDACTED_MARKER)
}

/** The incoming secret leaves the stored one as it is (absent or the marker). */
export function keepsStoredSecret(holder: SecretHolder): boolean {
  const field = secretFieldOf(holder.kind)
  if (field === null) return true
  const incoming = holder.providerConfig[field]
  return incoming === undefined || incoming === REDACTED_MARKER
}

/** Write-side merge (the notifiers mergeSecrets semantics over the kind's field). */
export function mergeProfileSecrets<T extends SecretHolder>(
  existing: SecretHolder | null,
  incoming: T,
): T {
  const field = secretFieldOf(incoming.kind)
  if (field === null) return incoming
  const value = incoming.providerConfig[field]
  if (value === REDACTED_MARKER || value === undefined) {
    // A kind change never inherits the old kind's key.
    const prior =
      existing !== null && existing.kind === incoming.kind ? profileSecretOf(existing) : undefined
    return withSecret(incoming, prior)
  }
  if (value === '' || typeof value !== 'string') return withSecret(incoming, undefined)
  return incoming
}
