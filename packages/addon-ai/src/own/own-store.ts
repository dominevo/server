/**
 * The rows of people's own accounts (planning#1699), always asked for with their owner: a person's
 * query cannot return somebody else's row. The keys are the records facade's to keep: the keychain
 * holds them, the row a marker.
 */
import {
  type RecordKindHandle,
  type RecordRow,
  type RecordsAccess,
  RecordSecretUnavailableError,
  recordSecretRef,
} from '@dominevo/types'
import { aiRecordKinds } from '../record-kinds.js'
import { readAllRows } from '../record-pages.js'
import { ownAccountIdOf } from './own-ids.js'
import type { StoredOwnAccount, StoredOwnSwitch } from './own-schema.js'
import { OWN_SERVICES } from './services.js'

export type OwnRow = RecordRow<StoredOwnAccount>

export const OWN_ACCOUNTS_KIND = 'personal-ai-accounts'
const SWITCH_ID = 'hub'

export type KeyRead =
  | { readonly kind: 'key'; readonly key: string }
  | { readonly kind: 'locked' }
  | { readonly kind: 'none' }

export class OwnAccountsStore {
  private constructor(
    private readonly rows: RecordKindHandle<StoredOwnAccount>,
    private readonly toggle: RecordKindHandle<StoredOwnSwitch>,
    private readonly owner: string,
  ) {}

  static of(records: Pick<RecordsAccess, 'kind' | 'owner'>): OwnAccountsStore {
    return new OwnAccountsStore(
      records.kind(aiRecordKinds[OWN_ACCOUNTS_KIND]),
      records.kind(aiRecordKinds['own-accounts-switch']),
      records.owner,
    )
  }

  /** Throws when it cannot be read: a switch nobody could look at is not an open one. */
  async allowed(): Promise<boolean> {
    return (await this.toggle.get(SWITCH_ID))?.data.allowed ?? true
  }

  async setAllowed(allowed: boolean): Promise<void> {
    await this.toggle.put({ id: SWITCH_ID, data: { allowed } })
  }

  /** The accounts of one person, in the order they were added. */
  async of(userId: string): Promise<readonly OwnRow[]> {
    const rows = await readAllRows(this.rows, { where: { userId } })
    return rows.toSorted((a, b) => a.data.addedAt - b.data.addedAt)
  }

  /** `null` for an id that is somebody else's exactly as for one that never was. */
  async one(userId: string, accountId: string): Promise<OwnRow | null> {
    return (await this.of(userId)).find(({ id }) => id === accountId) ?? null
  }

  async with(userId: string, service: string): Promise<OwnRow | null> {
    return (await readAllRows(this.rows, { where: { userId, service } }))[0] ?? null
  }

  async keyOf(row: OwnRow): Promise<KeyRead> {
    try {
      const key = (await this.rows.getResolved(row.id))?.data.apiKey
      return key === undefined || key === '' ? { kind: 'none' } : { kind: 'key', key }
    } catch (err) {
      if (err instanceof RecordSecretUnavailableError) return { kind: 'locked' }
      throw err
    }
  }

  /** `false` = the keychain cannot keep a secret now, and nothing was written. */
  async add(id: string, data: StoredOwnAccount): Promise<boolean> {
    return this.keep(() => this.rows.put({ id, data }, { ifRev: 0 }))
  }

  /**
   * Changes the row as it was read. One that was removed or changed since stays so. Without a new
   * key in `change`, the one in the keychain is left alone.
   */
  async change(row: OwnRow, change: Partial<StoredOwnAccount>): Promise<boolean> {
    const data = { ...row.data, ...change }
    return this.keep(() => this.rows.put({ id: row.id, data }, { ifRev: row.rev }))
  }

  private async keep(write: () => Promise<unknown>): Promise<boolean> {
    try {
      await write()
      return true
    } catch (err) {
      if (err instanceof RecordSecretUnavailableError) return false
      throw err
    }
  }

  delete(accountId: string): Promise<boolean> {
    return this.rows.delete(accountId)
  }

  /** Where the keychain keeps the key of an account. */
  keyRefOf(accountId: string): string {
    return recordSecretRef(this.owner, OWN_ACCOUNTS_KIND, accountId, 'apiKey')
  }

  /** Every place a key of this person may be, with or without a row. */
  keyRefsOf(userId: string, rows: readonly OwnRow[], salt: string): readonly string[] {
    const ids = [
      ...rows.map(({ id }) => id),
      ...OWN_SERVICES.map(({ service }) => ownAccountIdOf(salt, userId, service)),
    ]
    return [...new Set(ids)].map((id) => this.keyRefOf(id))
  }

  /** Who has an account with which service: all an administrator is told. */
  async owners(): Promise<readonly Pick<StoredOwnAccount, 'userId' | 'service'>[]> {
    const rows = await readAllRows(this.rows)
    return rows.map(({ data: { userId, service } }) => ({ userId, service }))
  }
}
