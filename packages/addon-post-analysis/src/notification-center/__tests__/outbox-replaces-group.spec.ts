/**
 * planning#1481, the group half: a covered rule in a group window. The window ending never
 * shortens the replace hold, and a summary is replaced only when the leader AND every folded
 * member are covered; members of a replaced group record who replaced them.
 *
 * Disarm: drop the `Math.max` in `releaseGroupHold` -> the hold case fails; judge only the
 * first fire time -> the "one member outside the window" case fails.
 */
import { DeviceType, NcRuleInputSchema, NcRuleSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcCoverWinner } from '../replace-cover.js'
import {
  type NcDeliverResult,
  NcOutbox,
  type NcOutboxEnqueueInput,
  type NcOutboxEntry,
} from '../outbox.js'
import { outboxEntryId } from '../outbox-key.js'
import { groupWindowSubject } from '../group-window-summary.js'
import { NC_SYSTEM_DEVICE_ID } from '../rule-engine.js'
import { NcTextCatalog } from '../text-catalog.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const T0 = 1_000_000
const WINNER: NcCoverWinner = {
  ruleId: 'door',
  ruleName: 'Doorbell',
  waitMs: 10_000,
  silenceMs: 60_000,
}

function row(
  ruleId: string,
  opts: {
    readonly target?: string
    readonly device?: number
    readonly record?: string
    readonly winners?: readonly NcCoverWinner[]
    readonly priority?: number
  } = {},
): NcOutboxEnqueueInput {
  const device = opts.device ?? 104
  return {
    ruleId,
    targetId: opts.target ?? 'phone',
    deviceId: device,
    recordKind: 'object-event',
    recordId: opts.record ?? `ev-${ruleId}`,
    payload: {
      ruleName: ruleId,
      delivery: 'immediate',
      priority: opts.priority ?? 3,
      media: 'best',
      ...(opts.winners !== undefined ? { replacers: opts.winners } : {}),
      subject: {
        deviceId: device,
        eventId: `ev-${ruleId}`,
        className: 'person',
        zones: [],
        timestamp: 1_000,
      },
    },
    ...(opts.winners !== undefined && opts.winners.length > 0
      ? { holdMs: Math.max(...opts.winners.map((w) => w.waitMs)) }
      : {}),
  }
}

function rig() {
  const world = makeNcRecords()
  const clock = { now: T0 }
  const sent: string[] = []
  const outbox = new NcOutbox({
    records: world.records,
    logger: makeSilentLogger(),
    deliver: async (entry): Promise<NcDeliverResult> => {
      sent.push(`${entry.ruleId}:${entry.recordId}`)
      return { ok: true, delivered: true }
    },
    now: () => clock.now,
    backoffBaseMs: 1_000,
    backoffCapMs: 1_000,
  })
  const tick = async (ms: number): Promise<void> => {
    clock.now += ms
    await outbox.drainOnce()
    await outbox.idle()
  }
  const status = async (ruleId: string, target = 'phone'): Promise<NcOutboxEntry | undefined> =>
    (await outbox.queryHistory({ ruleId, limit: 10 })).find((e) => e.targetId === target)
  return { outbox, clock, sent, tick, status, world }
}

const RULE = NcRuleSchema.parse({
  ...NcRuleInputSchema.parse({
    name: 'Problems',
    delivery: 'system-event',
    conditions: { systemEvent: { kinds: ['device-offline'] } },
    targets: [{ targetId: 'phone' }],
  }),
  id: 'person',
  createdBy: 'admin',
  createdAt: 1,
  updatedAt: 1,
})

/** A member held by a group window: a system-event row of one camera, carrying its winners. */
function member(record: string, device = 104): NcOutboxEnqueueInput {
  const base = row('person', { winners: [WINNER], record, device })
  return {
    ...base,
    recordKind: 'system-event',
    holdMs: 0,
    payload: {
      ...base.payload,
      delivery: 'system-event',
      media: 'none',
      groupHold: { key: 'k', openedAt: T0, releaseAt: T0 + 60_000 },
      subject: {
        deviceId: device,
        className: 'system',
        zones: [],
        timestamp: 1_000,
        systemEvent: {
          kind: 'device-offline',
          subject: `device-offline:${device}`,
          bodyKey: 'system.device-offline.body',
          deviceId: device,
          deviceType: DeviceType.Lock,
          textParams: { deviceId: String(device), deviceName: `Lock ${device}` },
          data: {},
        },
      },
    },
  }
}

/**
 * The summary the way the window builds it: the PRODUCTION `groupWindowSubject` decides its
 * camera (the system's, not any member's) and its record id.
 */
function summaryOf(members: readonly NcOutboxEnqueueInput[], at: number): NcOutboxEnqueueInput {
  const entries: NcOutboxEntry[] = members.map((m) => ({
    id: outboxEntryId(m),
    ruleId: m.ruleId,
    targetId: m.targetId,
    deviceId: m.deviceId,
    recordKind: m.recordKind,
    recordId: m.recordId,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: at,
    createdAt: at,
    updatedAt: at,
    payload: m.payload,
  }))
  const subject = groupWindowSubject({
    rule: RULE,
    entries,
    texts: new NcTextCatalog({ language: 'en' }),
    nowMs: at,
    openedAt: T0,
    targetId: 'phone',
  })
  if (subject === null) throw new Error('the window said nothing')
  expect(subject.deviceId).toBe(NC_SYSTEM_DEVICE_ID)
  const base = row('person', { record: subject.recordId })
  return {
    ...base,
    deviceId: subject.deviceId,
    recordKind: 'system-event',
    payload: {
      ...base.payload,
      delivery: 'system-event',
      media: 'none',
      subject: {
        deviceId: subject.deviceId,
        className: 'system',
        zones: [],
        timestamp: at,
        ...(subject.systemEvent !== undefined ? { systemEvent: subject.systemEvent } : {}),
      },
    },
  }
}

describe('a covered row in a group window', () => {
  it('a single release does not shorten the replace hold', async () => {
    const r = rig()
    await r.outbox.enqueue([member('m1')])
    await r.tick(1_000)
    await r.outbox.releaseGroupHold(outboxEntryId(member('m1')))
    await r.tick(1_000)
    expect(r.sent).toEqual([])
    await r.tick(10_000)
    expect(r.sent).toEqual(['person:m1'])
  })

  it('a single release is still covered by a winner that rings inside the hold', async () => {
    const r = rig()
    await r.outbox.enqueue([member('m1')])
    await r.outbox.releaseGroupHold(outboxEntryId(member('m1')))
    await r.tick(2_000)
    await r.outbox.enqueue([row('door')])
    await r.tick(0)
    await r.tick(9_000)
    expect(r.sent).toEqual(['door:ev-door'])
    expect((await r.status('person'))?.payload.replacedBy).toMatchObject({ ruleId: 'door' })
  })

  it('a summary is replaced when the leader and every member are covered, and members say by whom', async () => {
    const r = rig()
    await r.outbox.enqueue([member('m1')])
    await r.tick(2_000)
    await r.outbox.enqueue([member('m2')])
    await r.outbox.enqueue([row('door')])
    await r.tick(0)
    const ids = [outboxEntryId(member('m1')), outboxEntryId(member('m2'))]
    await r.outbox.commitGrouped([summaryOf([member('m1'), member('m2')], r.clock.now)], ids)
    await r.tick(15_000)
    expect(r.sent).toEqual(['door:ev-door'])
    const all = await r.outbox.queryHistory({ ruleId: 'person', limit: 10 })
    expect(all).toHaveLength(3)
    for (const e of all) {
      expect(e.status).toBe('sent')
      expect(e.payload.replacedBy).toMatchObject({ ruleId: 'door' })
    }
  })

  it('a summary is sent when one member is on a camera the winner never rang on', async () => {
    const r = rig()
    await r.outbox.enqueue([member('m1', 104)])
    await r.outbox.enqueue([member('m2', 105)])
    await r.outbox.enqueue([row('door')])
    await r.tick(0)
    const ms = [member('m1', 104), member('m2', 105)]
    await r.outbox.commitGrouped([summaryOf(ms, r.clock.now)], ms.map(outboxEntryId))
    await r.tick(15_000)
    expect(r.sent.filter((x) => x.startsWith('person:')).length).toBe(1)
  })

  it('a summary is sent when one member falls outside the winner window', async () => {
    const r = rig()
    await r.outbox.enqueue([member('m1')])
    await r.tick(20_000)
    await r.outbox.enqueue([member('m2')])
    await r.outbox.enqueue([row('door')])
    await r.tick(0)
    const ids = [outboxEntryId(member('m1')), outboxEntryId(member('m2'))]
    await r.outbox.commitGrouped([summaryOf([member('m1'), member('m2')], r.clock.now)], ids)
    await r.tick(15_000)
    expect(r.sent.filter((x) => x.startsWith('person:')).length).toBe(1)
    const members = (await r.outbox.queryHistory({ ruleId: 'person', limit: 10 })).filter(
      (e) => e.recordKind !== 'system-event' || e.deviceId !== NC_SYSTEM_DEVICE_ID,
    )
    for (const e of members) expect(e.payload.replacedBy).toBeUndefined()
  })
})
