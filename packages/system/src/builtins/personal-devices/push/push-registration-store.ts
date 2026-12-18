import type { RecordKindHandle, RecordsAccess } from '@dominevo/types'
import { personalDevicePushRecordKinds, type PushRegistrationBody } from './push-record-kinds.js'

/** A registration with the send credential resolved from the keychain. */
export interface ResolvedPushRegistration {
  readonly body: PushRegistrationBody
  readonly sendCredential: string
}

/** The one writer of the `push-registrations` rows (guard `check-keychain-backed-rows`). */
export class PushRegistrationStore {
  private constructor(private readonly kind: RecordKindHandle<PushRegistrationBody>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): PushRegistrationStore {
    return new PushRegistrationStore(
      records.kind(personalDevicePushRecordKinds['push-registrations']),
    )
  }

  /** The row without its credential (a marker stays a marker). */
  async get(deviceId: number): Promise<PushRegistrationBody | null> {
    return (await this.kind.get(String(deviceId)))?.data ?? null
  }

  /** The row with the credential; null when either is missing. */
  async getResolved(deviceId: number): Promise<ResolvedPushRegistration | null> {
    const row = await this.kind.getResolved(String(deviceId))
    if (row === null) return null
    const sendCredential = row.data.sendCredential
    if (sendCredential === undefined || sendCredential === '') return null
    return { body: row.data, sendCredential }
  }

  /** Every registration's device id and row (credentials stay markers), read through the owner's own connection. */
  async list(): Promise<
    readonly {
      readonly deviceId: number
      readonly body: PushRegistrationBody
    }[]
  > {
    const out: {
      readonly deviceId: number
      readonly body: PushRegistrationBody
    }[] = []
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        limit: 500,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const row of page.records) {
        const deviceId = Number(row.id)
        if (Number.isInteger(deviceId)) out.push({ deviceId, body: row.data })
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
  }

  async put(deviceId: number, body: PushRegistrationBody): Promise<void> {
    await this.kind.put({ id: String(deviceId), deviceId, data: body })
  }

  /** RFC 7396 merge of the named fields; `null` removes one. A missing row is an error. */
  async patch(deviceId: number, partial: Readonly<Record<string, unknown>>): Promise<void> {
    await this.kind.patch(String(deviceId), partial)
  }

  async delete(deviceId: number): Promise<boolean> {
    return this.kind.delete(String(deviceId))
  }
}
