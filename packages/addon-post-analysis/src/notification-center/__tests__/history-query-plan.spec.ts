/**
 * The delivery-history read (`nc.listHistory`, own or `allUsers`) is served from an index that ends in the
 * fire time, so its range AND its newest-first order come from the index: proved on the real records engine,
 * from the statement the outbox really prepares (D447) — not from SQL this spec spells out itself.
 */
import Database from 'better-sqlite3'
import { RecordsEngine } from '@dominevo/server/system'
import { createRecordsAccess, type RecordsTransport } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import { NcOutbox, type NcOutboxEnqueueInput } from '../outbox.js'

const OWNER = 'pipeline-analytics'

function engineTransport(engine: RecordsEngine): RecordsTransport {
  const as = <I extends object>(input: I): I & { readonly owner: string } =>
    Object.assign({}, input, { owner: OWNER })
  return {
    declareKinds: (i) => engine.declareKinds(as(i)),
    get: (i) => engine.get(as(i)),
    getMany: (i) => engine.getMany(as(i)),
    secretRefs: (i) => engine.secretRefs(as(i)),
    put: (i) => engine.put(as(i)),
    putMany: (i) => engine.putMany(as(i)),
    patch: (i) => engine.patch(as(i)),
    delete: (i) => engine.delete(as(i)),
    deleteMany: (i) => engine.deleteMany(as(i)),
    query: (i) => engine.query(as(i)),
    count: (i) => engine.count(as(i)),
    histogram: (i) => engine.histogram(as(i)),
    aggregate: (i) => engine.aggregate(as(i)),
    deleteWhere: (i) => engine.deleteWhere(as(i)),
    transact: (i) => engine.transact(as(i)),
    deleteDevice: (i) => engine.deleteDevice(as(i)),
    allocateId: (i) => engine.allocateId(as(i)),
  }
}

interface PlanRow {
  readonly detail: string
}

function input(n: number, targetId: string, deviceId: number): NcOutboxEnqueueInput {
  return {
    ruleId: 'rule-1',
    targetId,
    deviceId,
    recordKind: 'object-event',
    recordId: `ev-${n}`,
    trackId: `trk-${n}`,
    payload: {
      ruleName: 'r',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      subject: {
        deviceId,
        trackId: `trk-${n}`,
        eventId: `ev-${n}`,
        className: 'person',
        zones: [],
        timestamp: 1_000 + n,
      },
    },
  }
}

describe('history read plan on the real records engine (D447)', () => {
  let db: Database.Database
  let prepared: string[]

  beforeEach(() => {
    prepared = []
  })
  afterEach(() => {
    vi.restoreAllMocks()
    db.close()
  })

  async function outbox(): Promise<NcOutbox> {
    db = new Database(':memory:')
    const engine = new RecordsEngine(db, { databaseId: 'events', logger: makeSilentLogger() })
    const records = createRecordsAccess({
      owner: OWNER,
      transport: engineTransport(engine),
      secrets: null,
    })
    await records.declare({ outbox: ncDurableRecordKinds.outbox })
    let now = 1_000_000
    const box = new NcOutbox({
      records,
      logger: makeSilentLogger(),
      deliver: async () => ({ ok: true }),
      now: () => now++,
    })
    await box.enqueue([input(1, 'a', 1), input(2, 'b', 2), input(3, 'a', 2)])
    return box
  }

  function capture(): void {
    const original = Database.prototype.prepare
    vi.spyOn(Database.prototype, 'prepare').mockImplementation(function (
      this: Database.Database,
      sql: string,
    ) {
      prepared.push(sql)
      return original.call(this, sql)
    })
  }

  function planOf(sql: string): string {
    const params = (sql.match(/\?/g) ?? []).map(() => 0)
    return db
      .prepare<unknown[], PlanRow>(`EXPLAIN QUERY PLAN ${sql}`)
      .all(...params)
      .map((r) => r.detail)
      .join(' | ')
  }

  async function plansOf(read: (box: NcOutbox) => Promise<unknown>): Promise<string[]> {
    const box = await outbox()
    capture()
    await read(box)
    return prepared
      .filter((sql) => /FROM records INDEXED BY/.test(sql) && /ORDER BY/.test(sql))
      .map(planOf)
  }

  it('an own or allUsers read (fire-time window only) walks the created index, with no sort step', async () => {
    const plans = await plansOf((box) =>
      box.queryHistory({ since: 0, until: 9_999_999, limit: 500 }),
    )
    expect(plans.length).toBeGreaterThan(0)
    for (const plan of plans) {
      expect(plan).toMatch(/USING (COVERING )?INDEX rx_\d+_created\b/)
      expect(plan).not.toContain('TEMP B-TREE')
    }
  })

  it('a camera-narrowed read walks the device_created index, with no sort step', async () => {
    const plans = await plansOf((box) =>
      box.queryHistory({ deviceId: 2, since: 0, until: 9_999_999, limit: 500 }),
    )
    expect(plans.length).toBeGreaterThan(0)
    for (const plan of plans) {
      expect(plan).toMatch(/USING (COVERING )?INDEX rx_\d+_device_created\b/)
      expect(plan).not.toContain('TEMP B-TREE')
    }
  })
})
