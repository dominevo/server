/**
 * Who operated a lock, for every provider (planning#1234): the ledger written when a slice's
 * `lastOperation.at` advances, the principal a derived lock row is given from it, and the
 * distinct users the rule editor's picker lists. Over the REAL records engine.
 */
import { createRecordsAccess, type DevicePrincipal, type LockOperation } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../../sqlite-storage/__tests__/support/records-world.js'
import { type CapturedLog, recordingLogger } from '../../__tests__/support/real-door.js'
import type { FieldChange } from '../change-coalescing.js'
import { EventFiresLedger } from '../event-fires-ledger.js'
import { LockOperationsLedger } from '../lock-operations-ledger.js'
import { TransitionsService } from '../transitions-service.js'

const T0 = Date.UTC(2026, 10, 1, 12, 0, 0)

function principal(
  name: string | null,
  userRef: string | null,
  method: DevicePrincipal['method'] = 'pin',
): DevicePrincipal {
  return { kind: 'lock-user', userRef, name, method, source: 'test' }
}

function slice(op: Partial<LockOperation> & { at: number }) {
  return {
    state: 'unlocked',
    lastChangedAt: op.at,
    lastOperation: { operation: 'unlock', principal: null, ...op },
  }
}

async function rig(changes: readonly FieldChange[] = []) {
  const world = makeRecordsWorld()
  await world.provider.init()
  const logs: CapturedLog[] = []
  const records = createRecordsAccess({
    owner: 'device-history',
    transport: world.transportFor('device-history'),
    secrets: null,
  })
  const logger = recordingLogger(logs)
  const fires = new EventFiresLedger({
    records,
    logger,
    schedule: () => () => undefined,
  })
  await fires.open()
  const lockOps = new LockOperationsLedger({ records, logger })
  await lockOps.open()
  const service = new TransitionsService({
    records,
    fires,
    lockOps,
    logger,
    clock: () => T0 + 1_000_000,
    derived: { read: async () => changes },
  })
  await service.open()
  return { lockOps, service, logs, world }
}

const unlockChange = (at: number): FieldChange => ({
  capName: 'lock-control',
  field: 'state',
  at,
  from: 'locked',
  to: 'unlocked',
})

describe('the principals read is index-served (D447)', () => {
  it('the statement the engine prepares walks the built-in (kind, device, at) index and sorts with no temp b-tree', async () => {
    const { lockOps, world } = await rig()
    for (let i = 0; i < 20; i += 1) {
      lockOps.handleState(
        5,
        'lock-control',
        slice({ at: T0 + i, principal: principal(`User ${i % 3}`, null) }),
      )
    }
    await lockOps.settled()
    const db = world.events.db
    const real = db.prepare.bind(db)
    const prepared: string[] = []
    const spy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      prepared.push(sql)
      return real(sql)
    })
    await lockOps.principals(5)
    spy.mockRestore()
    const select = prepared.find((sql) => /^\s*SELECT/.test(sql) && /FROM records\b/.test(sql))
    if (select === undefined)
      throw new Error(`no records SELECT was prepared: ${prepared.join(' | ')}`)
    const params = Array.from({ length: (select.match(/\?/g) ?? []).length }, () => 5)
    const plan = real(`EXPLAIN QUERY PLAN ${select}`)
      .all(...params)
      .map((row) =>
        typeof row === 'object' && row !== null && 'detail' in row ? String(row.detail) : '',
      )
      .join(' | ')
    expect(plan).toMatch(/USING (COVERING )?INDEX records_kind_device_at/)
    expect(plan).not.toContain('TEMP B-TREE')
  })
})

describe('a device being removed', () => {
  it('drops an operation that arrives meanwhile, and says so on the device', async () => {
    const { lockOps, logs } = await rig()
    const removal = lockOps.removeDevice(5)
    lockOps.handleState(5, 'lock-control', slice({ at: T0, principal: principal('Alice', null) }))
    await removal
    await lockOps.settled()
    expect(JSON.stringify(logs)).toContain('device is being removed')
    expect(JSON.stringify(logs)).toContain('"deviceId":5')
  })
})

describe('lock operations ledger', () => {
  it('records an operation when lastOperation advances, for any provider', async () => {
    const { lockOps, service } = await rig()
    lockOps.handleState(5, 'lock-control', slice({ at: T0, principal: principal('Alice', null) }))
    await lockOps.settled()
    const answer = await service.listLockPrincipals(5)
    expect(answer.principals.map((p) => p.name)).toEqual(['Alice'])
  })

  it('ignores another cap, an older operation, and a slice with none', async () => {
    const { lockOps, service } = await rig()
    lockOps.handleState(5, 'switch', slice({ at: T0, principal: principal('Eve', null) }))
    lockOps.handleState(
      5,
      'lock-control',
      slice({ at: T0 + 10, principal: principal('Alice', null) }),
    )
    lockOps.handleState(5, 'lock-control', slice({ at: T0, principal: principal('Old', null) }))
    lockOps.handleState(5, 'lock-control', {
      state: 'locked',
      lastChangedAt: 1,
    })
    await lockOps.settled()
    expect((await service.listLockPrincipals(5)).principals.map((p) => p.name)).toEqual(['Alice'])
  })

  it('lists distinct users newest first, by slot else by name, and skips the unnamed', async () => {
    const { lockOps, service } = await rig()
    const ops: readonly [number, DevicePrincipal | null][] = [
      [T0, principal('Alice', '3')],
      [T0 + 1, principal('Bob', null)],
      [T0 + 2, null],
      [T0 + 3, principal('ALICE', '3', 'fingerprint')],
      [T0 + 4, principal(null, null)],
      [T0 + 5, principal(' bob ', null)],
    ]
    for (const [at, who] of ops)
      lockOps.handleState(5, 'lock-control', slice({ at, principal: who }))
    await lockOps.settled()
    const answer = await service.listLockPrincipals(5)
    expect(answer.complete).toBe(true)
    expect(answer.principals.map((p) => [p.name, p.lastAt, p.method])).toEqual([
      [' bob ', T0 + 5, 'pin'],
      ['ALICE', T0 + 3, 'fingerprint'],
    ])
  })

  it('answers an empty list for a lock no one has operated, and keeps devices apart', async () => {
    const { lockOps, service } = await rig()
    lockOps.handleState(5, 'lock-control', slice({ at: T0, principal: principal('Alice', null) }))
    await lockOps.settled()
    expect(await service.listLockPrincipals(6)).toEqual({
      principals: [],
      complete: true,
    })
  })
})

describe('a derived lock row', () => {
  it('names the user the lock reported for that edge (a provider with no event fires)', async () => {
    const { lockOps, service } = await rig([unlockChange(T0 + 2_000)])
    lockOps.handleState(5, 'lock-control', slice({ at: T0, principal: principal('Alice', null) }))
    await lockOps.settled()
    const page = await service.list({ deviceId: 5, limit: 10 })
    const row = page.transitions.find((t) => t.capName === 'lock-control')
    expect(row?.actor).toEqual({
      kind: 'device',
      principal: principal('Alice', null),
    })
  })

  it('does not name a user for an operation that disagrees or is too far away', async () => {
    const { lockOps, service } = await rig([unlockChange(T0 + 60_000)])
    lockOps.handleState(5, 'lock-control', slice({ at: T0, principal: principal('Alice', null) }))
    lockOps.handleState(
      5,
      'lock-control',
      slice({
        at: T0 + 60_000,
        operation: 'lock',
        principal: principal('Bob', null),
      }),
    )
    await lockOps.settled()
    const page = await service.list({ deviceId: 5, limit: 10 })
    expect(page.transitions.find((t) => t.capName === 'lock-control')?.actor).toEqual({
      kind: 'device',
    })
  })
})
