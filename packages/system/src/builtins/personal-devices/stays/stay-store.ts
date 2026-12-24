import type { RecordKindHandle, RecordRow, RecordsAccess } from '@dominevo/types'
import { personalDeviceStayRecordKinds, type SavedStayBody } from './stay-record-kinds.js'

/** One saved stay. `rev` guards the address write against a row that changed meanwhile. */
export interface SavedStay {
  readonly id: string
  readonly deviceId: number
  readonly startMs: number
  readonly rev: number
  readonly body: SavedStayBody
}

export interface NewStay {
  readonly startMs: number
  readonly body: SavedStayBody
}

/** What reading the stays needs of the saved rows. */
export interface SavedStayReader {
  first(deviceId: number): Promise<SavedStay | null>
  last(deviceId: number): Promise<SavedStay | null>
  /** The rows that overlap the window, oldest first. */
  overlapping(deviceId: number, sinceMs: number, untilMs: number): Promise<readonly SavedStay[]>
}

export type StayMove = 'none' | 'repointed' | 'merged'

/** Rows per page and per write; a move writes two ops per row, under the batch bound. */
const PAGE = 400

const idOf = (deviceId: number, startMs: number): string => `${deviceId}:${startMs}`

function savedOf(row: RecordRow<SavedStayBody>): SavedStay | null {
  if (row.deviceId === null || row.at === null) return null
  return { id: row.id, deviceId: row.deviceId, startMs: row.at, rev: row.rev, body: row.data }
}

function allSaved(rows: readonly RecordRow<SavedStayBody>[]): SavedStay[] {
  return rows.flatMap((row) => savedOf(row) ?? [])
}

/** The `stays` rows of the personal devices (D1250). */
export class StayStore implements SavedStayReader {
  private readonly rows: RecordKindHandle<SavedStayBody>

  constructor(private readonly records: Pick<RecordsAccess, 'kind' | 'transact'>) {
    this.rows = records.kind(personalDeviceStayRecordKinds.stays)
  }

  async first(deviceId: number): Promise<SavedStay | null> {
    const { records } = await this.rows.query({ deviceId, limit: 1 })
    return allSaved(records)[0] ?? null
  }

  async last(deviceId: number): Promise<SavedStay | null> {
    const { records } = await this.rows.query({ deviceId, desc: true, limit: 1 })
    return allSaved(records)[0] ?? null
  }

  async overlapping(
    deviceId: number,
    sinceMs: number,
    untilMs: number,
  ): Promise<readonly SavedStay[]> {
    // Stays follow each other, so only the newest one that starts before the window can reach in.
    const before = await this.rows.query({ deviceId, atTo: sinceMs, desc: true, limit: 1 })
    const inside = await this.pages({ deviceId, atFrom: sinceMs, atTo: untilMs })
    const byId = new Map(
      [...allSaved(before.records), ...inside].map((stay) => [stay.id, stay] as const),
    )
    return [...byId.values()]
      .filter((stay) => stay.startMs < untilMs && stay.body.endMs > sinceMs)
      .sort((a, b) => a.startMs - b.startMs)
  }

  /** Every row whose address is still to be found, whatever its device. */
  open(): Promise<readonly SavedStay[]> {
    return this.pages({ where: { addressWork: 'open' } })
  }

  /** Rows out, rows in, in one transaction: all of it or nothing. */
  async rewrite(
    deviceId: number,
    remove: readonly string[],
    put: readonly NewStay[],
  ): Promise<void> {
    const ops = [
      ...remove.map((id) => this.rows.txDelete(id)),
      ...(await Promise.all(
        put.map(({ startMs, body }) =>
          this.rows.txPut({ id: idOf(deviceId, startMs), deviceId, at: startMs, data: body }),
        ),
      )),
    ]
    if (ops.length > 0) await this.records.transact(ops)
  }

  /** Write the answer of the address pass; throws when the row is gone or changed meanwhile. */
  async setAddress(
    stay: SavedStay,
    patch: Partial<
      Pick<
        SavedStayBody,
        'address' | 'addressLanguage' | 'addressState' | 'addressWork' | 'attempts'
      >
    >,
  ): Promise<void> {
    await this.rows.patch(stay.id, patch, { ifRev: stay.rev })
  }

  /** The rows of a duplicate record of a phone go to the survivor; a stay both hold stays the survivor's. */
  async moveTo(fromDeviceId: number, toDeviceId: number, dryRun: boolean): Promise<StayMove> {
    const own = await this.pages({ deviceId: fromDeviceId })
    if (own.length === 0) return 'none'
    const outcome = (await this.first(toDeviceId)) === null ? 'repointed' : 'merged'
    if (dryRun) return outcome
    for (let i = 0; i < own.length; i += PAGE) {
      const page = own.slice(i, i + PAGE)
      const held = await this.rows.getMany(page.map((stay) => idOf(toDeviceId, stay.startMs)))
      const taken = new Set(held.map((row) => row.id))
      const put = page.filter((stay) => !taken.has(idOf(toDeviceId, stay.startMs)))
      await this.rewrite(
        toDeviceId,
        page.map((stay) => stay.id),
        put,
      )
    }
    return outcome
  }

  removeDevice(deviceId: number): Promise<number> {
    return this.rows.deleteWhere({ deviceId })
  }

  countOf(deviceId: number): Promise<number> {
    return this.rows.count({ deviceId })
  }

  private async pages(
    query: Omit<Parameters<RecordKindHandle<SavedStayBody>['query']>[0], 'cursor' | 'limit'>,
  ): Promise<SavedStay[]> {
    const out: SavedStay[] = []
    let cursor: string | null = null
    do {
      const page: {
        readonly records: readonly RecordRow<SavedStayBody>[]
        readonly nextCursor: string | null
      } = await this.rows.query({ ...query, limit: PAGE, ...(cursor === null ? {} : { cursor }) })
      out.push(...allSaved(page.records))
      cursor = page.nextCursor
    } while (cursor !== null)
    return out
  }
}
