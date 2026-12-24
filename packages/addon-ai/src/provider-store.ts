/**
 * Provider store over the `llm-providers` record kind (planning#880).
 *
 * A provider is one account or one machine: a catalog type, a name and the `providerConfig` its
 * wire needs. The row keeps `providerConfig` minus the type's ONE secret field, which lives in the
 * row's keychain slot (`apiKey`, `.meta({ secret: true })`): this store moves the value between the
 * two, exactly as the profile store did before the key moved here. The value of every extra header
 * is held the same way, in the row's `extraHeaders` slot (`header-secrets.ts`). The facade writes the
 * value to the keychain FIRST and the row holds only a marker bound to its own ref, so this store
 * never sees a marker and never builds a ref (D878, D879).
 *
 * A secret the keychain cannot serve right now is left off the provider and reported by
 * `lockedReason`, so a call fails explicitly instead of going out unauthenticated.
 */
import {
  type IScopedLogger,
  type LlmProviderConfig,
  type RecordKindHandle,
  type RecordRow,
  type RecordsAccess,
  RecordsError,
  RecordSecretUnavailableError,
  REDACTED_SECRET,
} from '@dominevo/types'
import { providerTypeOf } from './catalog/provider-types.js'
import { headersForRow, splitHeaders, withStoredHeaders } from './header-secrets.js'
import { secretFieldOf } from './kinds/provider-config.js'
import { aiRecordKinds, type LlmProviderBody } from './record-kinds.js'
import { readAllRows } from './record-pages.js'

/** A secret (the key or a header value) could not be stored: refused, never written as plaintext. */
export class ProviderKeyStorageUnavailableError extends Error {
  constructor(
    readonly providerId: string,
    reason: string,
  ) {
    super(
      `a secret of provider "${providerId}" cannot be stored: ${reason}. ` +
        'Unlock the keychain (System -> Secrets) and save again.',
    )
    this.name = 'ProviderKeyStorageUnavailableError'
  }
}

/** One provider, with its key resolved when the keychain served it. */
export interface ProviderRecord {
  readonly id: string
  readonly providerType: string
  readonly name: string
  /** The profile kind (the wire's client) a profile on this provider has. */
  readonly kind: string
  /**
   * The non-secret fields, plus the key under `secretFieldOf(kind)` when it was resolved, plus
   * `extraHeaders`: a header without a `value` is one the keychain did not serve.
   */
  readonly providerConfig: LlmProviderConfig
  /** A key is stored (resolved or not). */
  readonly hasKey: boolean
  /** Why a stored secret (key or header value) is unusable right now. */
  readonly lock?: string
}

/**
 * A provider as the store writes it: the key and the headers sit in `providerConfig`. A header
 * without a `value` keeps the one stored under its name.
 */
export interface ProviderDraft {
  readonly id: string
  readonly providerType: string
  readonly name: string
  readonly providerConfig: LlmProviderConfig
}

interface ProviderRead {
  readonly row: RecordRow<LlmProviderBody>
  readonly key?: string
  readonly lock?: string
}

/** What went wrong, without the error's own text: it is logged next to a secret's row. */
function failureOf(err: unknown): string {
  if (err instanceof RecordsError) return err.code
  return err instanceof Error ? err.name : 'unknown'
}

function kindOfType(providerType: string): string {
  const spec = providerTypeOf(providerType)
  if (spec === null) throw new Error(`unknown provider type "${providerType}"`)
  return spec.kind
}

function toRecord(read: ProviderRead): ProviderRecord | null {
  const { row } = read
  const spec = providerTypeOf(row.data.providerType)
  if (spec === null) return null
  const field = secretFieldOf(spec.kind)
  const config = withStoredHeaders(row.data.providerConfig, row.data.extraHeaders)
  return {
    id: row.id,
    providerType: row.data.providerType,
    name: row.data.name,
    kind: spec.kind,
    providerConfig:
      field !== null && read.key !== undefined ? { ...config, [field]: read.key } : config,
    hasKey: row.data.apiKey !== undefined,
    ...(read.lock !== undefined ? { lock: read.lock } : {}),
  }
}

export class ProviderStore {
  /** providerId -> why a secret of it is unusable, from the latest read of that provider. */
  private readonly locked = new Map<string, string>()

  constructor(
    private readonly providers: RecordKindHandle<LlmProviderBody>,
    private readonly logger?: IScopedLogger,
  ) {}

  static of(records: Pick<RecordsAccess, 'kind'>, logger?: IScopedLogger): ProviderStore {
    return new ProviderStore(records.kind(aiRecordKinds['llm-providers']), logger)
  }

  /**
   * Move the header values an older version kept in plain text inside `providerConfig` to the
   * keychain. Runs at every start and finds nothing once done. The facade writes the keychain
   * first and the row after it, in one row write that also drops the plain values, so a refusal
   * leaves the row as it was: it keeps working from the plain values and the next start tries
   * again. Never throws, and never logs a value.
   */
  async sealPlainHeaders(): Promise<void> {
    let rows: readonly RecordRow<LlmProviderBody>[]
    try {
      rows = await readAllRows(this.providers)
    } catch (err: unknown) {
      this.logger?.warn('AI provider headers not checked for plain values; retried at next start', {
        meta: { error: failureOf(err) },
      })
      return
    }
    for (const row of rows) await this.sealRow(row)
  }

  private async sealRow(row: RecordRow<LlmProviderBody>): Promise<void> {
    const { config, headers } = splitHeaders(row.data.providerConfig)
    if (headers === undefined) return
    const failed = (error: string): void => {
      this.logger?.warn(
        'AI provider header values are still in plain text; the move to the keychain is retried at next start',
        { meta: { providerId: row.id, error } },
      )
    }
    if (headers === null || headers.some((h) => h.value === undefined)) {
      failed('malformed-headers')
      return
    }
    try {
      // `row.data.apiKey` is the read token, which keeps the stored key.
      const data: LlmProviderBody = {
        ...row.data,
        providerConfig: config,
        extraHeaders: headersForRow(headers),
      }
      await this.providers.put({ id: row.id, data }, { ifRev: row.rev })
      this.logger?.info('AI provider header values moved to the keychain', {
        meta: { providerId: row.id, headers: headers.length },
      })
    } catch (err: unknown) {
      failed(failureOf(err))
    }
  }

  lockedReason(providerId: string): string | null {
    return this.locked.get(providerId) ?? null
  }

  private remember(reads: readonly ProviderRead[]): ProviderRead[] {
    for (const read of reads) {
      if (read.lock !== undefined) this.locked.set(read.row.id, read.lock)
      else this.locked.delete(read.row.id)
    }
    return [...reads]
  }

  private served(row: RecordRow<LlmProviderBody>): ProviderRead {
    const key = row.data.apiKey
    return { row, ...(key === undefined ? {} : { key }) }
  }

  private async readOne(row: RecordRow<LlmProviderBody>): Promise<ProviderRead> {
    if (row.data.apiKey === undefined && row.data.extraHeaders === undefined)
      return this.served(row)
    try {
      const resolved = await this.providers.getResolved(row.id)
      return resolved === null ? { row, lock: 'the row is gone' } : this.served(resolved)
    } catch (err: unknown) {
      if (err instanceof RecordSecretUnavailableError) return { row, lock: err.message }
      throw err
    }
  }

  private async readAll(): Promise<ProviderRead[]> {
    try {
      const rows = await readAllRows(this.providers, {}, { resolveSecrets: true })
      return this.remember(rows.map((row) => this.served(row)))
    } catch (err: unknown) {
      if (!(err instanceof RecordSecretUnavailableError)) throw err
    }
    // At least one secret cannot be served: say which, and serve the others.
    const rows = await readAllRows(this.providers)
    return this.remember(await Promise.all(rows.map((row) => this.readOne(row))))
  }

  /** Every provider with its key resolved (or the reason it could not be). */
  async list(): Promise<ProviderRecord[]> {
    return (await this.readAll()).flatMap((read) => {
      const record = toRecord(read)
      return record === null ? [] : [record]
    })
  }

  async getById(id: string): Promise<ProviderRecord | null> {
    const row = await this.providers.get(id)
    if (row === null) return null
    const [read] = this.remember([await this.readOne(row)])
    return read === undefined ? null : toRecord(read)
  }

  /**
   * Save a provider. A non-empty secret (`providerConfig[secretFieldOf(kind)]`, and the value of
   * each extra header) goes to the keychain FIRST and the row gets the marker; a locked keychain refuses the whole save. No
   * secret removes the stored key. `keepStoredKey` leaves the row's stored key exactly as it is,
   * for a save that carried no new key while the stored one cannot be read.
   */
  async upsert(
    draft: ProviderDraft,
    opts: { readonly keepStoredKey?: boolean } = {},
  ): Promise<void> {
    const field = secretFieldOf(kindOfType(draft.providerType))
    const { [field ?? '']: secret, ...rest } = draft.providerConfig
    const { config, headers } = splitHeaders(field === null ? draft.providerConfig : rest)
    if (headers === null) throw new Error(`provider "${draft.name}": malformed extra headers`)
    const common: LlmProviderBody = {
      providerType: draft.providerType,
      name: draft.name,
      providerConfig: config,
      ...(headers === undefined || headers.length === 0
        ? {}
        : { extraHeaders: headersForRow(headers) }),
    }
    let data: LlmProviderBody = common
    if (opts.keepStoredKey === true) {
      const stored = await this.providers.get(draft.id)
      if (stored?.data.apiKey !== undefined) data = { ...common, apiKey: REDACTED_SECRET }
    } else if (field !== null && typeof secret === 'string' && secret.length > 0) {
      data = { ...common, apiKey: secret }
    }
    try {
      await this.providers.put({ id: draft.id, data })
    } catch (err: unknown) {
      if (err instanceof RecordSecretUnavailableError) {
        throw new ProviderKeyStorageUnavailableError(draft.id, err.message)
      }
      throw err
    }
    this.locked.delete(draft.id)
  }

  async delete(id: string): Promise<void> {
    await this.providers.delete(id)
    this.locked.delete(id)
  }
}
