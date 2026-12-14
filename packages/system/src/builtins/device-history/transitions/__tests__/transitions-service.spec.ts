/**
 * The transition ledger over the REAL records engine (two in-memory SQLite
 * files, the real provider). Only the hub and time are stand-ins.
 */
import { createRecordsAccess, type DeviceTransition } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../../sqlite-storage/__tests__/support/records-world.js'
import { type CapturedLog, recordingLogger } from '../../__tests__/support/real-door.js'
import { DAY_MS } from '../../time/bucket-time.js'
import type { FieldChange } from '../change-coalescing.js'
import { EventFiresLedger } from '../event-fires-ledger.js'
import { LockOperationsLedger } from '../lock-operations-ledger.js'
import { KERNEL_CALLER, TransitionsService } from '../transitions-service.js'

const T0 = Date.UTC(2026, 10, 1, 12, 0, 0)

function transition(over: Partial<DeviceTransition> & { id: string }): DeviceTransition {
  return {
    deviceId: 1,
    at: T0,
    capName: 'switch',
    field: 'on',
    from: false,
    to: true,
    outcome: 'ok',
    actor: {
      kind: 'user',
      userId: 'u1',
      username: 'ada',
      credential: 'session',
    },
    ...over,
  }
}

let receiveClock = T0

async function makeRig(changes: readonly FieldChange[] = []) {
  const world = makeRecordsWorld()
  await world.provider.init()
  const logs: CapturedLog[] = []
  const records = createRecordsAccess({
    owner: 'device-history',
    transport: world.transportFor('device-history'),
    secrets: null,
  })
  let yields = 0
  const fires = new EventFiresLedger({
    records,
    logger: recordingLogger(logs),
    schedule: () => () => undefined,
    now: () => receiveClock,
  })
  await fires.open()
  const lockOps = new LockOperationsLedger({ records, logger: recordingLogger(logs) })
  await lockOps.open()
  const service = new TransitionsService({
    records,
    fires,
    lockOps,
    logger: recordingLogger(logs),
    clock: () => T0 + 1_000_000,
    derived: {
      read: async (_deviceId, w) =>
        changes.filter((c) => w.capName === undefined || c.capName === w.capName),
    },
    yieldNow: async () => {
      yields += 1
    },
  })
  await service.open()
  return { service, fires, lockOps, logs, yields: () => yields }
}

describe('record', () => {
  it('writes a batch from the kernel and reads it back', async () => {
    const { service } = await makeRig()
    const result = await service.record(KERNEL_CALLER, [
      transition({ id: '1:1:0', at: T0 }),
      transition({ id: '1:2:0', at: T0 + 1000, to: false, from: true }),
    ])
    expect(result).toEqual({ written: 2, refused: [] })
    const page = await service.list({ deviceId: 1, limit: 10 })
    expect(page.transitions.map((t) => t.id)).toEqual(['1:2:0', '1:1:0'])
    expect((await service.status()).rows).toBe(2)
  })

  it('refuses a stamped addon and an unstamped caller as not-kernel, and counts it', async () => {
    const { service, logs } = await makeRig()
    const rows = [transition({ id: '1:1:0' })]
    for (const caller of ['core-blocks', null]) {
      const result = await service.record(caller, rows)
      expect(result).toEqual({
        written: 0,
        refused: [{ id: '1:1:0', reason: 'not-kernel' }],
      })
    }
    expect((await service.list({ deviceId: 1, limit: 10 })).transitions).toEqual([])
    expect((await service.status()).refused).toEqual({ 'not-kernel': 2 })
    expect(logs.some((l) => l.level === 'warn' && l.message.includes('not-kernel'))).toBe(true)
  })

  it('is idempotent on the id', async () => {
    const { service } = await makeRig()
    const row = transition({ id: '1:1:0' })
    await service.record(KERNEL_CALLER, [row])
    await service.record(KERNEL_CALLER, [row])
    expect((await service.status()).rows).toBe(1)
  })

  it('refuses a derived-looking row (outcome device): only commands are stored', async () => {
    const { service } = await makeRig()
    const result = await service.record(KERNEL_CALLER, [
      transition({ id: '1:d:0', outcome: 'device', actor: { kind: 'device' } }),
      transition({ id: '1:k:0', at: T0 + 1 }),
    ])
    expect(result.written).toBe(1)
    expect(result.refused).toEqual([{ id: '1:d:0', reason: 'invalid' }])
  })

  it('refuses a row the engine rejects as invalid and still writes the others', async () => {
    const { service, logs } = await makeRig()
    const huge = transition({
      id: '1:9:0',
      command: {
        commandId: 'c',
        method: 'setState',
        args: { blob: 'x'.repeat(200_000) },
        requestedAt: T0,
      },
    })
    const result = await service.record(KERNEL_CALLER, [transition({ id: '1:1:0' }), huge])
    expect(result.written).toBe(1)
    expect(result.refused).toEqual([{ id: '1:9:0', reason: 'invalid' }])
    expect(logs.some((l) => l.tags['deviceId'] === 1)).toBe(true)
  })
})

describe('reads', () => {
  const change = (at: number, over: Partial<FieldChange> = {}): FieldChange => ({
    capName: 'switch',
    field: 'on',
    at,
    from: false,
    to: true,
    ...over,
  })

  async function seeded() {
    const rig = await makeRig([change(T0 + 3)])
    await rig.service.record(KERNEL_CALLER, [
      transition({ id: '1:1:0', at: T0 + 1 }),
      transition({
        id: '1:2:0',
        at: T0 + 2,
        capName: 'brightness',
        field: 'level',
        from: 1,
        to: 2,
      }),
      transition({
        id: '1:4:0',
        at: T0 + 4,
        outcome: 'failed',
        actor: { kind: 'addon', addonId: 'addon-export-alexa' },
      }),
      transition({ id: '2:1:0', deviceId: 2, at: T0 + 5, outcome: 'failed' }),
    ])
    return rig
  }

  const idsOf = (page: { transitions: readonly { id: string }[] }) =>
    page.transitions.map((t) => t.id)
  const CHANGE_ID = `chg:1:${T0 + 3}:switch.on`

  it('merges the stored commands with the derived changes, newest first', async () => {
    const { service } = await seeded()
    const page = await service.list({ deviceId: 1, limit: 50 })
    expect(idsOf(page)).toEqual(['1:4:0', CHANGE_ID, '1:2:0', '1:1:0'])
    const derived = page.transitions.find((t) => t.id === CHANGE_ID)
    expect(derived).toMatchObject({
      outcome: 'device',
      actor: { kind: 'device' },
      from: false,
      to: true,
    })
  })

  it('filters a device by cap, by actor kind and by outcome, one at a time', async () => {
    const { service } = await seeded()
    const ids = async (input: Parameters<TransitionsService['list']>[0]) =>
      idsOf(await service.list(input))
    expect(await ids({ deviceId: 1, capName: 'brightness', limit: 50 })).toEqual(['1:2:0'])
    expect(await ids({ deviceId: 1, capName: 'switch', limit: 50 })).toEqual([
      '1:4:0',
      CHANGE_ID,
      '1:1:0',
    ])
    expect(await ids({ deviceId: 1, actorKind: 'device', limit: 50 })).toEqual([CHANGE_ID])
    expect(await ids({ deviceId: 1, actorKind: 'addon', limit: 50 })).toEqual(['1:4:0'])
    expect(await ids({ deviceId: 1, outcome: 'failed', limit: 50 })).toEqual(['1:4:0'])
    expect(await ids({ deviceId: 1, outcome: 'ok', limit: 50 })).toEqual(['1:2:0', '1:1:0'])
  })

  it('narrows to a time window', async () => {
    const { service } = await seeded()
    const page = await service.list({
      deviceId: 1,
      atFrom: T0 + 2,
      atTo: T0 + 4,
      limit: 50,
    })
    expect(idsOf(page)).toEqual([CHANGE_ID, '1:2:0'])
  })

  it('refuses a call that names two filters', async () => {
    const { service } = await seeded()
    await expect(
      service.list({
        deviceId: 1,
        capName: 'switch',
        outcome: 'ok',
        limit: 10,
      }),
    ).rejects.toThrow(/one of/)
  })

  it('pages across both sources with a cursor that is stable at every boundary', async () => {
    const { service } = await seeded()
    const all = idsOf(await service.list({ deviceId: 1, limit: 50 }))
    for (const limit of [1, 2, 3]) {
      const seen: string[] = []
      let cursor: string | undefined
      for (let guard = 0; guard < 10; guard += 1) {
        const page = await service.list({
          deviceId: 1,
          limit,
          ...(cursor !== undefined ? { cursor } : {}),
        })
        seen.push(...idsOf(page))
        if (page.nextCursor === null) break
        cursor = page.nextCursor
      }
      expect(seen).toEqual(all)
    }
  })

  it('keeps a command and a change of the same millisecond apart across a page boundary', async () => {
    const rig = await makeRig([change(T0 + 9)])
    await rig.service.record(KERNEL_CALLER, [transition({ id: '1:9:0', at: T0 + 9 })])
    const first = await rig.service.list({ deviceId: 1, limit: 1 })
    const second = await rig.service.list({
      deviceId: 1,
      limit: 1,
      cursor: first.nextCursor ?? '',
    })
    expect([...idsOf(first), ...idsOf(second)]).toEqual(['1:9:0', `chg:1:${T0 + 9}:switch.on`])
    expect(second.nextCursor).toBeNull()
  })

  it('pages commands of one millisecond whose sequence crosses 9 to 10 without dropping or repeating one', async () => {
    const rig = await makeRig()
    const ids = ['8', '9', '10', '11'].map((n) => `1:${T0 + 5}:c${n}`)
    await rig.service.record(
      KERNEL_CALLER,
      ids.map((id) => transition({ id, at: T0 + 5 })),
    )
    const seen: string[] = []
    let cursor: string | undefined
    for (let guard = 0; guard < 10; guard += 1) {
      const page = await rig.service.list({
        deviceId: 1,
        limit: 1,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      seen.push(...idsOf(page))
      if (page.nextCursor === null) break
      cursor = page.nextCursor
    }
    expect(seen).toEqual(ids.toReversed())
  })

  it('answers an empty page for a device with none', async () => {
    const { service } = await makeRig()
    expect(await service.list({ deviceId: 77, limit: 3 })).toEqual({
      transitions: [],
      nextCursor: null,
    })
  })

  it('gets one stored command only for its own device, never a derived row', async () => {
    const { service } = await seeded()
    expect((await service.get({ deviceId: 1, id: '1:2:0' }))?.capName).toBe('brightness')
    expect(await service.get({ deviceId: 2, id: '1:2:0' })).toBeNull()
    expect(await service.get({ deviceId: 1, id: CHANGE_ID })).toBeNull()
  })

  it('lists the fleet newest first from the stored commands, narrowed by actor kind or outcome', async () => {
    const { service } = await seeded()
    const ids = async (input: Parameters<TransitionsService['listRecent']>[0]) =>
      idsOf(await service.listRecent(input))
    expect(await ids({ limit: 50 })).toEqual(['2:1:0', '1:4:0', '1:2:0', '1:1:0'])
    expect(await ids({ actorKind: 'addon', limit: 50 })).toEqual(['1:4:0'])
    expect(await ids({ actorKind: 'device', limit: 50 })).toEqual([])
    expect(await ids({ outcome: 'failed', limit: 50 })).toEqual(['2:1:0', '1:4:0'])
  })
})

describe('retention and removal', () => {
  it('keeps the row at the cutoff, deletes older ones in day slices, yielding between them', async () => {
    const { service, yields } = await makeRig()
    const cutoff = T0
    await service.record(KERNEL_CALLER, [
      transition({ id: '1:a:0', at: cutoff - 3 * DAY_MS - 5 }),
      transition({ id: '1:b:0', at: cutoff - 2 * DAY_MS }),
      transition({ id: '1:c:0', at: cutoff - 1 }),
      transition({ id: '1:d:0', at: cutoff }),
      transition({ id: '1:e:0', at: cutoff + 1 }),
    ])
    const deleted = await service.sweep(cutoff)
    expect(deleted).toBe(3)
    const left = await service.list({ deviceId: 1, limit: 10 })
    expect(left.transitions.map((t) => t.id)).toEqual(['1:e:0', '1:d:0'])
    expect(yields()).toBeGreaterThanOrEqual(3)
  })

  it('sweeps nothing from an empty ledger', async () => {
    const { service, yields } = await makeRig()
    expect(await service.sweep(T0)).toBe(0)
    expect(yields()).toBe(0)
  })

  it('deletes the rows of a removed device and counts rows per device', async () => {
    const { service } = await makeRig()
    await service.record(KERNEL_CALLER, [
      transition({ id: '1:1:0' }),
      transition({ id: '1:2:0', at: T0 + 1 }),
      transition({ id: '2:1:0', deviceId: 2 }),
    ])
    expect(await service.countByDevice()).toEqual(
      expect.arrayContaining([
        { deviceId: 1, count: 2 },
        { deviceId: 2, count: 1 },
      ]),
    )
    expect(await service.removeDevice(1)).toBe(2)
    expect((await service.list({ deviceId: 1, limit: 10 })).transitions).toEqual([])
    expect((await service.list({ deviceId: 2, limit: 10 })).transitions).toHaveLength(1)
  })
})

describe('event fires (D1159)', () => {
  // A press is received when its stamp says: the ledger decides a burst on the receive clock.
  const press = (eventType: string, timestamp: number, seq: number, deviceId = 1) => {
    receiveClock = timestamp
    return {
      deviceId,
      eventType,
      data: null,
      timestamp,
      seq,
    }
  }

  it('reads a fire as a device row of the event-emitter cap, with its burst', async () => {
    const { service, fires } = await makeRig()
    fires.handleEvent(press('rotate_left', T0, 1))
    fires.handleEvent(press('rotate_left', T0 + 200, 2))
    fires.handleEvent(press('single', T0 + 5000, 3))
    fires.handleEvent(press('single', T0 + 6000, 4, 2))
    await fires.flush()
    const page = await service.list({ deviceId: 1, limit: 10 })
    expect(page.transitions).toEqual([
      {
        id: `f:1:${T0 + 5000}:3:single`,
        deviceId: 1,
        at: T0 + 5000,
        capName: 'event-emitter',
        field: 'event',
        from: null,
        to: 'single',
        outcome: 'device',
        actor: { kind: 'device' },
        fire: { eventType: 'single', lastAt: T0 + 5000, count: 1 },
      },
      {
        id: `f:1:${T0}:1:rotate_left`,
        deviceId: 1,
        at: T0,
        capName: 'event-emitter',
        field: 'event',
        from: null,
        to: 'rotate_left',
        outcome: 'device',
        actor: { kind: 'device' },
        fire: { eventType: 'rotate_left', lastAt: T0 + 200, count: 2 },
      },
    ])
  })

  it('carries the principal of a fire on the device actor and on the burst', async () => {
    const { service, fires } = await makeRig()
    const principal = {
      kind: 'lock-user',
      userRef: '4',
      name: 'Ada',
      method: 'fingerprint',
      source: 'credential:fingerprint',
    } as const
    fires.handleEvent({ ...press('unlocked', T0, 1), principal })
    await fires.flush()
    const page = await service.list({ deviceId: 1, limit: 10 })
    expect(page.transitions).toHaveLength(1)
    expect(page.transitions[0]?.actor).toEqual({ kind: 'device', principal })
    expect(page.transitions[0]?.fire?.principal).toEqual(principal)
  })

  it('merges fires with commands and derived changes under one cursor, losing and repeating none', async () => {
    const change: FieldChange = {
      capName: 'battery',
      field: 'level',
      at: T0 + 1500,
      from: 80,
      to: 79,
    }
    const { service, fires } = await makeRig([change])
    await service.record(KERNEL_CALLER, [
      transition({ id: '1:1:c0', at: T0 + 1000 }),
      transition({ id: '1:2:c1', at: T0 + 3000 }),
    ])
    fires.handleEvent(press('single', T0 + 1000, 1))
    fires.handleEvent(press('double', T0 + 2000, 2))
    fires.handleEvent(press('hold', T0 + 4000, 3))
    await fires.flush()
    const seen: string[] = []
    let cursor: string | undefined
    for (let i = 0; i < 10; i += 1) {
      const page = await service.list({
        deviceId: 1,
        limit: 1,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      seen.push(...page.transitions.map((t) => t.fire?.eventType ?? t.id))
      if (page.nextCursor === null) break
      cursor = page.nextCursor
    }
    expect(seen).toEqual([
      'hold',
      '1:2:c1',
      'double',
      `chg:1:${T0 + 1500}:battery.level`,
      'single',
      '1:1:c0',
    ])
  })

  it('selects fires by their cap and as the device actor, and leaves them out of an outcome filter', async () => {
    const { service, fires } = await makeRig()
    await service.record(KERNEL_CALLER, [transition({ id: '1:1:c0', at: T0 })])
    fires.handleEvent(press('single', T0 + 1000, 1))
    await fires.flush()
    const ids = async (filter: Partial<Parameters<typeof service.list>[0]>) =>
      (await service.list({ deviceId: 1, limit: 10, ...filter })).transitions.map(
        (t) => t.fire?.eventType ?? t.id,
      )
    expect(await ids({ capName: 'event-emitter' })).toEqual(['single'])
    expect(await ids({ capName: 'switch' })).toEqual(['1:1:c0'])
    expect(await ids({ actorKind: 'device' })).toEqual(['single'])
    expect(await ids({ actorKind: 'user' })).toEqual(['1:1:c0'])
    expect(await ids({ outcome: 'ok' })).toEqual(['1:1:c0'])
    expect(await ids({ atFrom: T0 + 1000 })).toEqual(['single'])
    expect(await ids({ atTo: T0 + 1000 })).toEqual(['1:1:c0'])
  })

  it('sweeps the fires with the commands, under the same cutoff', async () => {
    const { service, fires } = await makeRig()
    await service.record(KERNEL_CALLER, [transition({ id: '1:1:c0', at: T0 - 3 * DAY_MS })])
    fires.handleEvent(press('single', T0 - 3 * DAY_MS, 1))
    fires.handleEvent(press('single', T0, 2))
    await fires.flush()
    expect(await service.sweep(T0 - DAY_MS)).toBe(2)
    expect((await service.list({ deviceId: 1, limit: 10 })).transitions.map((t) => t.at)).toEqual([
      T0,
    ])
  })
})
