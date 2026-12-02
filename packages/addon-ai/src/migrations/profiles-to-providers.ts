/**
 * Profiles that carried their own connection become providers plus profiles (planning#880).
 *
 * Before, a profile row was the whole thing: wire kind, endpoint, key, node and parameters. Now an
 * account or a machine is a PROVIDER record and a profile points at it. Every profile row that
 * still has no `providerId` is migrated here:
 *
 *   - rows of the older FLAT shape (D893) are first lifted into `providerConfig`, and a key left
 *     in plaintext inside it is taken as the key (D987), so this one pass is the whole history;
 *   - the provider type is read off the row's kind and endpoint (a LAN `:1234` server is LM Studio,
 *     `api.mistral.ai` is Mistral...), anything unrecognised stays `openai-compatible`;
 *   - rows with the same type, endpoint, headers, node and KEY are ONE provider: the key is read
 *     out of the profile's keychain slot and written into the provider's own, keychain to keychain,
 *     never logged, never kept in a row;
 *   - the profile keeps its id (`llm.generate { profileId }` keeps working), its model, its
 *     parameters and its switch; the connection fields leave it.
 *
 * Order matters and is the restart story: the provider is written FIRST, then the profiles that use
 * it. A crash between the two leaves the profile legacy and the provider present, and the next boot
 * does the same work again onto the same deterministic provider id (a hash of type, connection and key). A key the keychain cannot serve
 * leaves its group untouched for the next boot; nothing is ever written half.
 *
 * Idempotent: a second pass finds no row without a `providerId`.
 */
import { createHash } from 'node:crypto'
import {
  isSecretFieldView,
  isSecretMarker,
  type MigrationProcedureResult,
  REDACTED_SECRET,
} from '@dominevo/types'
import { providerTypeOf } from '../catalog/provider-types.js'
import { secretFieldOf } from '../kinds/provider-config.js'
import { migrateProfileBody } from '../profile-migration.js'

/** One stored profile row as the records door shows it (the key slot unresolved). */
export interface ProfileRowState {
  readonly id: string
  readonly data: Readonly<Record<string, unknown>>
}

/** A provider row as the migration hands it over; `apiKey` is plaintext the door moves to the keychain. */
export interface ProviderRowData {
  readonly providerType: string
  readonly name: string
  readonly providerConfig: Record<string, unknown>
  readonly apiKey?: string
}

export interface ProfilesToProvidersPorts {
  /** Every `llm-profiles` row, UNRESOLVED. Throws when the list cannot be read. */
  listProfileRows(): Promise<readonly ProfileRowState[]>
  /** The plaintext key held by a legacy profile's keychain slot; `undefined` = none. Throws when it cannot be served. */
  readProfileKey(profileId: string): Promise<string | undefined>
  /** Create or replace one provider; a plaintext `apiKey` is written to the keychain first. */
  putProvider(id: string, data: ProviderRowData): Promise<void>
  /** Replace one profile row (no key slot: the old one goes with the row). */
  putProfile(id: string, data: Record<string, unknown>): Promise<void>
  /** What the migration says about a decision it took; never carries a value. */
  warn(message: string): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The provider type a profile of `kind` on `config` is. */
export function inferProviderType(kind: string, config: Readonly<Record<string, unknown>>): string {
  if (kind === 'managed-local' || kind === 'apple-foundation') return kind
  if (kind === 'anthropic' || kind === 'google' || kind === 'openai') return kind
  const baseUrl = typeof config.baseUrl === 'string' ? config.baseUrl : ''
  let host = ''
  let port = ''
  try {
    const url = new URL(baseUrl)
    host = url.hostname.toLowerCase()
    port = url.port
  } catch {
    return 'openai-compatible'
  }
  if (host === 'api.openai.com') return 'openai'
  if (host === 'api.mistral.ai') return 'mistral'
  if (host === 'api.x.ai') return 'xai'
  if (host === 'api.deepseek.com') return 'deepseek'
  if (host === 'openrouter.ai') return 'openrouter'
  if (host === 'api.groq.com') return 'groq'
  if (port === '1234') return 'lmstudio'
  if (port === '11434') return 'ollama'
  if (port === '8080') return 'mlx-llamacpp'
  return 'openai-compatible'
}

/** A secret value that is neither absent, the redaction token, a marker nor a form view. */
function plaintextOf(value: unknown): string | undefined {
  return typeof value === 'string' &&
    value !== '' &&
    value !== REDACTED_SECRET &&
    !isSecretMarker(value) &&
    !isSecretFieldView(value)
    ? value
    : undefined
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(value[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/** One legacy row, split into the provider part and the profile part. */
interface Split {
  readonly id: string
  readonly providerType: string
  readonly connection: Record<string, unknown>
  /** The key, or what must be read from the slot to get it. */
  readonly keyInConfig: string | undefined
  readonly keyInSlot: boolean
  readonly profile: Record<string, unknown>
}

function split(row: ProfileRowState): Split | null {
  const { body } = migrateProfileBody({ ...row.data })
  const kind = typeof body.kind === 'string' ? body.kind : ''
  if (kind === '') return null
  const config = isRecord(body.providerConfig) ? { ...body.providerConfig } : {}
  const field = secretFieldOf(kind)
  const keyInConfig = field === null ? undefined : plaintextOf(config[field])
  if (field !== null) delete config[field]
  const { model: reference, ...connection } = config
  const managed = kind === 'managed-local' && isRecord(reference)
  const { kind: _kind, providerConfig: _config, apiKey: slot, ...rest } = body
  return {
    id: row.id,
    providerType: inferProviderType(kind, config),
    connection: managed ? connection : config,
    keyInConfig,
    keyInSlot: slot === REDACTED_SECRET || isSecretMarker(slot),
    profile: { ...rest, ...(managed ? { modelRef: reference } : {}) },
  }
}

interface Group {
  /** What makes two profiles one provider: type, connection and key, stably serialised. */
  readonly identity: string
  readonly providerType: string
  readonly connection: Record<string, unknown>
  readonly key: string | undefined
  readonly members: Split[]
}

function nameOf(providerType: string, connection: Readonly<Record<string, unknown>>): string {
  const label = providerTypeOf(providerType)?.label ?? providerType
  const url = typeof connection.baseUrl === 'string' ? connection.baseUrl : ''
  try {
    const host = new URL(url).host
    if (host !== '' && providerTypeOf(providerType)?.cloud !== true) return `${label} (${host})`
  } catch {
    // no endpoint to name: the label alone
  }
  const node = typeof connection.nodeId === 'string' ? connection.nodeId : ''
  return node === '' ? label : `${label} (${node})`
}

/**
 * A provider's id comes from what makes it that provider, not from whichever profile happened to
 * be first: a retry that finds only some of the group's profiles still lands on the same row. The
 * identity carries the key, so it is only ever hashed, and the digest is cut short.
 */
export function providerIdOf(identity: string): string {
  return `prov-${createHash('sha256').update(identity).digest('hex').slice(0, 10)}`
}

export async function profilesToProviders(
  ports: ProfilesToProvidersPorts,
): Promise<MigrationProcedureResult> {
  const rows = await ports.listProfileRows()
  const legacy = rows.filter((row) => typeof row.data.providerId !== 'string')
  if (legacy.length === 0) return { outcome: 'already-done', summary: { rows: rows.length } }

  let failed = 0
  const groups = new Map<string, Group>()
  for (const row of [...legacy].sort((a, b) => a.id.localeCompare(b.id))) {
    const parts = split(row)
    if (parts === null) {
      ports.warn(`LLM profile "${row.id}" names no kind; left as it was`)
      failed += 1
      continue
    }
    let key = parts.keyInConfig
    if (key === undefined && parts.keyInSlot) {
      try {
        key = await ports.readProfileKey(row.id)
      } catch (err: unknown) {
        ports.warn(
          `the key of LLM profile "${row.id}" cannot be read now (${err instanceof Error ? err.message : String(err)}); it is moved on the next boot`,
        )
        failed += 1
        continue
      }
    }
    const identity = stable([parts.providerType, parts.connection, key ?? null])
    const found = groups.get(identity)
    if (found === undefined) {
      groups.set(identity, {
        identity,
        providerType: parts.providerType,
        connection: parts.connection,
        key,
        members: [parts],
      })
    } else {
      found.members.push(parts)
    }
  }

  const taken = new Map<string, number>()
  let migrated = 0
  for (const group of groups.values()) {
    const first = group.members[0]
    if (first === undefined) continue
    const providerId = providerIdOf(group.identity)
    const base = nameOf(group.providerType, group.connection)
    const seen = (taken.get(base) ?? 0) + 1
    taken.set(base, seen)
    try {
      await ports.putProvider(providerId, {
        providerType: group.providerType,
        name: seen === 1 ? base : `${base} ${String(seen)}`,
        providerConfig: group.connection,
        ...(group.key !== undefined ? { apiKey: group.key } : {}),
      })
    } catch (err: unknown) {
      ports.warn(
        `LLM provider for profile "${first.id}" could not be written: ${err instanceof Error ? err.message : String(err)}`,
      )
      failed += group.members.length
      continue
    }
    for (const member of group.members) {
      try {
        await ports.putProfile(member.id, { ...member.profile, providerId })
        migrated += 1
      } catch (err: unknown) {
        ports.warn(
          `LLM profile "${member.id}" could not be rewritten: ${err instanceof Error ? err.message : String(err)}`,
        )
        failed += 1
      }
    }
  }
  if (failed > 0)
    throw new Error(`${String(failed)} LLM profile row(s) could not be moved to a provider`)
  return {
    outcome: 'done',
    summary: { profiles: migrated, providers: groups.size, rows: rows.length },
  }
}
