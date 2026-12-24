import type { RecordKindHandle, RecordRow, RecordsAccess } from '@dominevo/types'
import { distanceM, STAY_MIN_RADIUS_M } from './stay-clustering.js'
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
  /** The oldest row computed from the device's own trail, of those that start at `fromMs` or later. */
  first(deviceId: number, fromMs?: number): Promise<SavedStay | null>
  /** The newest row computed from the device's own trail: where the next computation starts. */
  last(deviceId: number): Promise<SavedStay | null>
  /** The rows that overlap the window, the moved ones too, oldest first. */
  overlapping(deviceId: number, sinceMs: number, untilMs: number): Promise<readonly SavedStay[]>
}

export type StayMove = 'none' | 'repointed' | 'merged'

/** Rows per page of a read. */
const PAGE = 400
/** Rows per write of a move: three ops per row at most, under the batch bound of 1000. */
const MOVE_PAGE = 300

interface RowPage {
  readonly records: readonly RecordRow<SavedStayBody>[]
  readonly nextCursor: string | null
}

const idOf = (deviceId: number, startMs: number): string => `${deviceId}:${startMs}`

function savedOf(row: RecordRow<SavedStayBody>): SavedStay | null {
  if (row.deviceId === null || row.at === null) return null
  return { id: row.id, deviceId: row.deviceId, startMs: row.at, rev: row.rev, body: row.data }
}

function allSaved(rows: readonly RecordRow<SavedStayBody>[]): SavedStay[] {
  return rows.flatMap((row) => savedOf(row) ?? [])
}

/** Two rows that tell of the same stay: at the same place, for some of the same time. */
function sameStay(a: NewStay, b: NewStay): boolean {
  return (
    a.startMs < b.body.endMs &&
    b.startMs < a.body.endMs &&
    distanceM(a.body.lat, a.body.lon, b.body.lat, b.body.lon) <= STAY_MIN_RADIUS_M
  )
}

/** `held` over the time of both, with the address it has; `held` itself when it covers `other`. */
function joinedStay(held: NewStay, other: NewStay): NewStay {
  const endMs = Math.max(held.body.endMs, other.body.endMs)
  if (other.startMs >= held.startMs && endMs === held.body.endMs) return held
  const first = other.startMs < held.startMs ? other : held
  return {
    startMs: first.startMs,
    body: {
      ...held.body,
      endMs,
      startClipped: first.body.startClipped,
      ...(held.body.formerOwner === true || other.body.formerOwner === true
        ? { formerOwner: true }
        : {}),
    },
  }
}

/** The `stays` rows of the personal devices (D1250). */
export class StayStore implements SavedStayReader {
  private readonly rows: RecordKindHandle<SavedStayBody>

  constructor(private readonly records: Pick<RecordsAccess, 'kind' | 'transact'>) {
    this.rows = records.kind(personalDeviceStayRecordKinds.stays)
  }

  first(deviceId: number, fromMs?: number): Promise<SavedStay | null> {
    return this.nextOwn({ deviceId, ...(fromMs === undefined ? {} : { atFrom: fromMs }) })
  }

  last(deviceId: number): Promise<SavedStay | null> {
    return this.nextOwn({ deviceId, desc: true })
  }

  async overlapping(
    deviceId: number,
    sinceMs: number,
    untilMs: number,
  ): Promise<readonly SavedStay[]> {
    // The stays of one trail follow each other, so only the newest one that starts before the window
    // can reach in. The moved ones come from other trails: each that ends later is looked at.
    const before = await this.nextOwn({ deviceId, atTo: sinceMs, desc: true })
    const moved = await this.pages({ where: { movedTo: deviceId, endMs: { gt: sinceMs } } })
    const inside = await this.pages({ deviceId, atFrom: sinceMs, atTo: untilMs })
    const byId = new Map(
      [...(before === null ? [] : [before]), ...moved, ...inside].map(
        (stay) => [stay.id, stay] as const,
      ),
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

  /**
   * The rows of a duplicate record of a phone go to the survivor; a stay both hold stays the
   * survivor's. A move cut short leaves a duplicate whose last days are computed and saved again: a
   * row that tells of a stay already moved joins that row instead of standing beside it.
   * `formerUntilMs`: the duplicate had another owner before this moment, and its rows from then are
   * marked, because the date goes with the duplicate.
   */
  async moveTo(
    fromDeviceId: number,
    toDeviceId: number,
    dryRun: boolean,
    formerUntilMs: number | null,
  ): Promise<StayMove> {
    const own = await this.pages({ deviceId: fromDeviceId })
    if (own.length === 0) return 'none'
    const outcome = (await this.countOf(toDeviceId)) === 0 ? 'repointed' : 'merged'
    if (dryRun) return outcome
    let moved: readonly NewStay[] = await this.pages({ where: { movedTo: toDeviceId } })
    for (let i = 0; i < own.length; i += MOVE_PAGE) {
      const page = own.slice(i, i + MOVE_PAGE)
      const held = await this.rows.getMany(page.map((stay) => idOf(toDeviceId, stay.startMs)))
      const taken = new Set(held.map((row) => row.id))
      const gone = new Set<string>(page.map((stay) => stay.id))
      const put = new Map<number, NewStay>()
      for (const { startMs, body } of page) {
        const former =
          body.formerOwner === true || (formerUntilMs !== null && startMs < formerUntilMs)
        const incoming: NewStay = {
          startMs,
          body: {
            ...body,
            origin: 'moved',
            movedTo: toDeviceId,
            ...(former ? { formerOwner: true } : {}),
          },
        }
        const same = moved.find((stay) => sameStay(stay, incoming))
        if (same === undefined && taken.has(idOf(toDeviceId, startMs))) continue
        const next = same === undefined ? incoming : joinedStay(same, incoming)
        if (next === same) continue
        if (same !== undefined && same.startMs !== next.startMs) {
          put.delete(same.startMs)
          gone.add(idOf(toDeviceId, same.startMs))
        }
        put.set(next.startMs, next)
        moved = [...moved.filter((stay) => stay !== same), next]
      }
      await this.rewrite(toDeviceId, [...gone], [...put.values()])
    }
    return outcome
  }

  removeDevice(deviceId: number): Promise<number> {
    return this.rows.deleteWhere({ deviceId })
  }

  countOf(deviceId: number): Promise<number> {
    return this.rows.count({ deviceId })
  }

  /** The first row in the order of `query` that the device's own trail gave. */
  private async nextOwn(query: {
    readonly deviceId: number
    readonly atFrom?: number
    readonly atTo?: number
    readonly desc?: boolean
  }): Promise<SavedStay | null> {
    let cursor: string | null = null
    do {
      const page: RowPage = await this.rows.query({
        ...query,
        // Without moved rows, the first one is it.
        limit: cursor === null ? 1 : PAGE,
        ...(cursor === null ? {} : { cursor }),
      })
      const own = allSaved(page.records).find((stay) => stay.body.origin === 'own')
      if (own !== undefined) return own
      cursor = page.nextCursor
    } while (cursor !== null)
    return null
  }

  private async pages(
    query: Omit<Parameters<RecordKindHandle<SavedStayBody>['query']>[0], 'cursor' | 'limit'>,
  ): Promise<SavedStay[]> {
    const out: SavedStay[] = []
    let cursor: string | null = null
    do {
      const page: RowPage = await this.rows.query({
        ...query,
        limit: PAGE,
        ...(cursor === null ? {} : { cursor }),
      })
      out.push(...allSaved(page.records))
      cursor = page.nextCursor
    } while (cursor !== null)
    return out
  }
}
