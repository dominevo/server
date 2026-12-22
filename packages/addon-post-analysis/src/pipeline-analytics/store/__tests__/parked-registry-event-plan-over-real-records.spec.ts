/**
 * EXPLAIN on the statements the real records engine prepares for the parked-registry ledger
 * (D447): the window read, the marker read and the trim's oldest-first read must be index
 * searches, never a table scan or a temp b-tree for the sort. The SQL is spied on `prepare`, not
 * re-spelled here.
 */

import { RecordsEngine } from '@dominevo/server/system'
import { createRecordsAccess, type RecordsTransport } from '@dominevo/types'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../__tests__/test-helpers.js'
import { buildParkedRegistryEvent } from '../../pipeline/stationary/registry-event-recorder.js'
import { pipelineAnalyticsRecordKinds } from '../../record-kinds.js'
import { wireParkedRegistryEventLedger } from '../event-ledger-wiring.js'
import { ParkedRegistryEventStore } from '../parked-registry-event-store.js'

const OWNER = 'pipeline-analytics'
const T0 = 1_800_000_000_000

function transport(engine: RecordsEngine): RecordsTransport {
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

describe('parked-registry ledger statements over the real records engine', () => {
  let db: Database.Database
  let store: ParkedRegistryEventStore
  let prepared: string[]

  beforeEach(async () => {
    db = new Database(':memory:')
    const engine = new RecordsEngine(db, { databaseId: 'events', logger: makeSilentLogger() })
    const records = createRecordsAccess({
      owner: OWNER,
      transport: transport(engine),
      secrets: null,
    })
    await records.declare({
      'parked-registry-events': pipelineAnalyticsRecordKinds['parked-registry-events'],
    })
    store = new ParkedRegistryEventStore({
      logger: makeSilentLogger(),
      ledger: wireParkedRegistryEventLedger({ records }),
      maxRows: 20,
      trimEvery: 1,
      now: () => T0,
    })
    await store.markOpen()
    prepared = []
    const original = Database.prototype.prepare
    vi.spyOn(Database.prototype, 'prepare').mockImplementation(function (
      this: Database.Database,
      sql: string,
    ) {
      prepared.push(sql)
      return original.call(this, sql)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    db.close()
  })

  function plans(): string[] {
    return prepared
      .filter((sql) => /^\s*(SELECT|DELETE)/i.test(sql) && sql.includes('FROM records'))
      .map((sql) => {
        const params = Array.from({ length: (sql.match(/\?/g) ?? []).length }, () => 1)
        return db
          .prepare(`EXPLAIN QUERY PLAN ${sql}`)
          .all(...params)
          .map((r) => String((r as { detail: unknown }).detail))
          .join(' | ')
      })
  }

  it('the window read, the marker read and the trim never scan the table or sort in a temp b-tree', async () => {
    for (let i = 0; i < 30; i++) {
      await store.append(
        buildParkedRegistryEvent({ kind: 'retired', at: T0 + i, deviceId: 3, entryId: `e${i}` }),
      )
    }
    prepared.length = 0
    await store.window({ deviceId: 3, from: T0, to: T0 + 100, limit: 50 })
    const window = plans()
    expect(window.length).toBeGreaterThan(0)
    for (const plan of window) {
      expect(plan).toContain('SEARCH')
      expect(plan).toContain('INDEX')
      expect(plan).not.toContain('TEMP B-TREE')
    }

    prepared.length = 0
    for (let i = 0; i < 3; i++) {
      await store.append(
        buildParkedRegistryEvent({
          kind: 'retired',
          at: T0 + 100 + i,
          deviceId: 3,
          entryId: `x${i}`,
        }),
      )
    }
    const trim = plans()
    expect(trim.length).toBeGreaterThan(0)
    for (const plan of trim) {
      expect(plan).toContain('SEARCH')
      expect(plan).not.toContain('TEMP B-TREE')
    }
  })
})
