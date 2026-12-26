/**
 * Which saved provider a profile row without one ran on: a comparison, never a guess
 * (`ProfileStore.relinkOrphans`).
 */
import type { ProviderRecord } from './provider-store.js'
import type { LlmProfileBody } from './record-kinds.js'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Key order is not a difference between two settings bags. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (!isRecord(value)) return JSON.stringify(value) ?? 'null'
  const entries = Object.keys(value)
    .toSorted()
    .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
  return `{${entries.join(',')}}`
}

/** A row read back may lack the field its schema requires: it was stored by an older version. */
export function namesProvider(body: LlmProfileBody): boolean {
  const providerId: unknown = body.providerId
  return typeof providerId === 'string' && providerId !== ''
}

/** The one provider that is the row's own old connection, or why none can be named. */
export function sameConnection(
  body: LlmProfileBody,
  providers: readonly ProviderRecord[],
): ProviderRecord | string {
  const legacy: Readonly<Record<string, unknown>> = { ...body }
  if (legacy.apiKey !== undefined) return 'the profile still holds a key of its own'
  const { kind, providerConfig } = legacy
  if (typeof kind !== 'string' || !isRecord(providerConfig)) {
    return 'the profile does not say what it ran on'
  }
  if (kind === 'managed-local') return 'the profile ran a model file on a node'
  const wanted = stable(providerConfig)
  const same = providers.filter((p) => p.kind === kind && stable(p.providerConfig) === wanted)
  const [only] = same
  if (only === undefined) return 'no saved provider is the same connection'
  if (same.length > 1) return 'more than one saved provider is the same connection'
  if (only.hasKey || only.providerConfig.extraHeaders !== undefined) {
    return 'the same connection holds a secret'
  }
  return only
}
