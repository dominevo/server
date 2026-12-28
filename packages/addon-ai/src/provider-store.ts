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
  type AccountQuota,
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
import { HeaderValueUnavailableError, type HttpHeader } from './kinds/http-connection.js'
import { secretFieldOf } from './kinds/provider-config.js'
import { aiRecordKinds, type LlmProviderBody } from './record-kinds.js'
import { readAllRows } from './record-pages.js'

/** A secret (the key or a header value) could not be stored: refused, never written as plaintext. */
export class ProviderKeyStorageUnavailableError extends Error {
  constructor(
    readonly providerId: string,
    reason: string,
  ) {
    // `reason` is the records facade's own sentence, which already says what to do about it.
    super(`a secret of provider "${providerId}" cannot be stored: ${reason}`)
    this.name = 'ProviderKeyStorageUnavailableError'
  }
}

/** What an administrator said of the account a provider is. */
export interface AccountTerms {
  /** `null` = nothing was said. */
  readonly usesYourData: boolean | null
  readonly quota: AccountQuota | null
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
  readonly terms: AccountTerms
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
  /** Absent keeps what is stored. */
  readonly terms?: AccountTerms
}

interface ProviderRead {
  readonly row: RecordRow<LlmProviderBody>
  readonly key?: string
  readonly lock?: string
}

/** The key the "rows could not be read" warning is remembered under; no row has an empty id. */
const ALL_ROWS = ''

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

function termsOfRow({ usesYourData, quota }: LlmProviderBody): AccountTerms {
  return { usesYourData: usesYourData ?? null, quota: quota ?? null }
}

/** The fields a row holds for the terms: what nobody said is not written. */
function rowOfTerms({
  usesYourData,
  quota,
}: AccountTerms): Pick<LlmProviderBody, 'usesYourData' | 'quota'> {
  return {
    ...(usesYourData === null ? {} : { usesYourData }),
    ...(quota === null ? {} : { quota }),
  }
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
    terms: termsOfRow(row.data),
  }
}

export class ProviderStore {
  /** providerId -> why a secret of it is unusable, from the latest read of that provider. */
  private readonly locked = new Map<string, string>()
  /** Plain header values are still in a row after a refused move (`sealPlainHeaders`). */
  private sealPending = false
  private sealing: Promise<void> | null = null
  /** rowId -> the cause last logged for it. */
  private readonly sealWarned = new Map<string, string>()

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
   * leaves the row as it was: it keeps working from the plain values.
   *
   * A move that was refused (a keychain locked at start) is tried again by the next provider
   * read or save, and by every one after it until it lands: this store is handed no signal for
   * "the keychain opened", and it runs no timer. Never throws, and never logs a value.
   */
  sealPlainHeaders(): Promise<void> {
    // One pass at a time: a read that arrives during a pass waits for it.
    this.sealing ??= this.sealAll().finally(() => {
      this.sealing = null
    })
    return this.sealing
  }

  private async sealAll(): Promise<void> {
    let rows: readonly RecordRow<LlmProviderBody>[]
    try {
      rows = await readAllRows(this.providers)
    } catch (err: unknown) {
      this.sealPending = true
      this.sealFailed(ALL_ROWS, failureOf(err))
      return
    }
    this.sealWarned.delete(ALL_ROWS)
    let left = false
    for (const row of rows) left = (await this.sealRow(row)) === 'retry' || left
    this.sealPending = left
  }

  /** Said once per row and cause, not at every read that tries again. */
  private sealFailed(rowId: string, error: string): void {
    if (this.sealWarned.get(rowId) === error) return
    this.sealWarned.set(rowId, error)
    if (rowId === ALL_ROWS) {
      this.logger?.warn(
        'AI provider headers not checked for plain values; retried at the next provider read or save',
        { meta: { error } },
      )
      return
    }
    this.logger?.warn(
      'AI provider header values are still in plain text; the move to the keychain is retried at the next provider read or save',
      { meta: { providerId: rowId, error } },
    )
  }

  /** `retry` = plain values are still in the row and another attempt can move them. */
  private async sealRow(row: RecordRow<LlmProviderBody>): Promise<'done' | 'retry'> {
    const { config, headers } = splitHeaders(row.data.providerConfig)
    if (headers === undefined) return 'done'
    if (headers === null || headers.some((h) => h.value === undefined)) {
      // Not a list of headers: no attempt can move it, only a save of the provider rewrites it.
      this.sealFailed(row.id, 'malformed-headers')
      return 'done'
    }
    try {
      // `row.data.apiKey` is the read token, which keeps the stored key.
      const data: LlmProviderBody = {
        ...row.data,
        providerConfig: config,
        extraHeaders: headersForRow(headers),
      }
      await this.providers.put({ id: row.id, data }, { ifRev: row.rev })
      this.sealWarned.delete(row.id)
      this.logger?.info('AI provider header values moved to the keychain', {
        meta: { providerId: row.id, headers: headers.length },
      })
      return 'done'
    } catch (err: unknown) {
      this.sealFailed(row.id, failureOf(err))
      return 'retry'
    }
  }

  /** The move a start could not finish, tried again before a provider is read or saved. */
  private async retrySeal(): Promise<void> {
    if (this.sealPending) await this.sealPlainHeaders()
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
    await this.retrySeal()
    return (await this.readAll()).flatMap((read) => {
      const record = toRecord(read)
      return record === null ? [] : [record]
    })
  }

  async getById(id: string): Promise<ProviderRecord | null> {
    await this.retrySeal()
    const row = await this.providers.get(id)
    if (row === null) return null
    const [read] = this.remember([await this.readOne(row)])
    return read === undefined ? null : toRecord(read)
  }

  /** What was said of the account, whatever the keychain can serve; `null` = no such provider. */
  async termsOf(id: string): Promise<AccountTerms | null> {
    const row = await this.providers.get(id)
    return row === null ? null : termsOfRow(row.data)
  }

  /**
   * Save a provider. A non-empty secret (`providerConfig[secretFieldOf(kind)]`, and the value of
   * each extra header) goes to the keychain FIRST and the row gets the marker; a locked keychain refuses the whole save. No
   * secret removes the stored key. `keepStoredKey` leaves the row's stored key exactly as it is,
   * for a save that carried no new key while the stored one cannot be read.
   *
   * A header without a `value` means "the one stored under this name in this row". Where the row
   * stores none (another id, a name it never had) there is nothing to keep, and the save is
   * refused with {@link HeaderValueUnavailableError}: it is never written as an empty header.
   */
  async upsert(
    draft: ProviderDraft,
    opts: { readonly keepStoredKey?: boolean } = {},
  ): Promise<void> {
    const field = secretFieldOf(kindOfType(draft.providerType))
    const { [field ?? '']: secret, ...rest } = draft.providerConfig
    const { config, headers } = splitHeaders(field === null ? draft.providerConfig : rest)
    if (headers === null) throw new Error(`provider "${draft.name}": malformed extra headers`)
    await this.retrySeal()
    await this.refuseUnstoredHeader(draft.id, headers ?? [])
    const stored = await this.providers.get(draft.id)
    const terms = draft.terms ?? (stored === null ? null : termsOfRow(stored.data))
    const common: LlmProviderBody = {
      providerType: draft.providerType,
      name: draft.name,
      providerConfig: config,
      ...(headers === undefined || headers.length === 0
        ? {}
        : { extraHeaders: headersForRow(headers) }),
      ...(terms === null ? {} : rowOfTerms(terms)),
    }
    let data: LlmProviderBody = common
    if (opts.keepStoredKey === true) {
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

  private async refuseUnstoredHeader(id: string, headers: readonly HttpHeader[]): Promise<void> {
    const kept = headers.filter((h) => h.value === undefined)
    if (kept.length === 0) return
    const stored = (await this.providers.get(id))?.data.extraHeaders ?? []
    // An unresolved read holds the "as stored" token where a value is in the keychain.
    const held = new Set(stored.filter((h) => h.value !== undefined).map((h) => h.name))
    const orphan = kept.find((h) => !held.has(h.name))
    if (orphan !== undefined) throw new HeaderValueUnavailableError(orphan.name)
  }

  async delete(id: string): Promise<void> {
    await this.providers.delete(id)
    this.locked.delete(id)
  }
}
