/**
 * planning#1263: the typed push actions the hub serves for a delivered notification.
 * `n` is the opaque `dlv_` reference the push named; the internal delivery id names nothing.
 * Disarm: resolve `n` as an outbox id again -> the reference cases answer unknown-notification
 * and the internal-id case runs; drop the owner check -> the "other person" rows fail; drop the range check -> the
 * bad-value rows fail; make DELETE a no-op -> the record row fails; make `deleteEntry` skip
 * the pending map -> the pending-row case fails.
 */
import {
  NC_DEFAULT_SNOOZE_MINUTES,
  NC_SNOOZE_MAX_MINUTES,
  type NcPushActionInput,
} from '@dominevo/types'
import type { SnoozeButtonRule } from '../action-buttons.js'
import { describe, expect, it } from 'vitest'
import type { NcSnoozeGrant } from '../action-token.js'
import type { NcSnoozeOwnerRead } from '../dispatcher.js'
import { outboxEntryId } from '../outbox-key.js'
import { DELIVERY_INDEX_TTL_MS, NcDeliveryIndex } from '../delivery-index.js'
import { NcOutbox, type NcOutboxEnqueueInput } from '../outbox.js'
import { applyPushAction } from '../push-actions.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const T0 = 1_000_000

function enqueueInput(covered?: readonly number[]): NcOutboxEnqueueInput {
  if (covered !== undefined) {
    // A list: filed under the system device, it names the devices it is about.
    return {
      ruleId: 'rule-1',
      targetId: 'tgt-1',
      deviceId: 0,
      recordKind: 'system-event',
      recordId: 'list-1',
      payload: {
        ruleName: 'Devices',
        delivery: 'immediate',
        priority: 3,
        media: 'none',
        subject: {
          deviceId: 0,
          className: 'device-offline',
          zones: [],
          timestamp: 1_000,
          systemEvent: {
            kind: 'device-offline',
            subject: 'group-window:rule-1:tgt-1',
            coveredDeviceIds: covered,
            data: {},
          },
        },
      },
    }
  }
  return {
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 104,
    recordKind: 'object-event',
    recordId: 'ev-1',
    trackId: 't1',
    payload: {
      ruleName: 'Garden',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      subject: {
        deviceId: 104,
        trackId: 't1',
        eventId: 'ev-1',
        className: 'person',
        zones: [],
        timestamp: 1_000,
      },
    },
  }
}

async function harness(
  opts: {
    owner?: NcSnoozeOwnerRead
    snoozeThrows?: boolean
    rule?: SnoozeButtonRule | null
    covered?: readonly number[]
  } = {},
) {
  const world = makeNcRecords()
  const outbox = new NcOutbox({
    records: world.records,
    logger: makeSilentLogger(),
    deliver: async () => ({ ok: false, error: 'later', permanent: false }),
    now: () => T0,
    backoffBaseMs: 1_000,
    backoffCapMs: 1_000,
  })
  await outbox.enqueue([enqueueInput(opts.covered)])
  const entry = outbox.pendingEntries()[0]
  if (entry === undefined) throw new Error('no entry')
  const grants: NcSnoozeGrant[] = []
  const deliveryIndex = new NcDeliveryIndex(() => T0)
  const ref = deliveryIndex.register({
    deliveryId: entry.id,
    ownerUserId: 'user-1',
    cameraDeviceId: 104,
    media: [],
  })
  const owner = opts.owner ?? { known: true, ownerUserId: 'user-1' }
  const host = {
    logger: makeSilentLogger(),
    now: () => T0,
    outbox,
    deliveryIndex,
    ruleOf: () => (opts.rule === undefined ? { conditions: {} } : opts.rule),
    snoozeOwnerOf: async () => owner,
    applyGrantedSnooze: async (g: NcSnoozeGrant) => {
      if (opts.snoozeThrows === true) throw new Error('alarm rule')
      grants.push(g)
      return (g.deviceIds ?? [g.deviceId]).map((deviceId) => ({
        id: `sn-${deviceId}`,
        userId: g.userId,
        scope: 'device' as const,
        deviceId,
        startedAt: T0,
        expiresAt: T0 + g.minutes * 60_000,
        global: false,
        summary: false,
      }))
    },
  }
  const run = (over: Partial<NcPushActionInput> & Pick<NcPushActionInput, 'type'>) =>
    applyPushAction(host, { n: ref, userId: 'user-1', ...over })
  return { outbox, entry, grants, run, host, ref }
}

describe('SNOOZE', () => {
  it('opens the per-rule snooze for the camera and the subject class, as the recipient', async () => {
    const h = await harness()
    expect(await h.run({ type: 'SNOOZE', value: 30 })).toEqual({ ok: true, snoozeIds: ['sn-104'] })
    expect(h.grants).toHaveLength(1)
    expect(h.grants[0]).toMatchObject({
      kind: 'snooze',
      ruleId: 'rule-1',
      userId: 'user-1',
      minutes: 30,
      classes: ['person'],
      deviceId: 104,
      targetId: 'tgt-1',
    })
  })
  it('on a list asks for the devices the list names and answers what it opened (D1352)', async () => {
    const h = await harness({ covered: [5, 7] })
    expect(await h.run({ type: 'SNOOZE', value: 30 })).toEqual({
      ok: true,
      snoozeIds: ['sn-5', 'sn-7'],
    })
    expect(h.grants[0]).toMatchObject({ deviceId: 0, deviceIds: [5, 7] })
  })
  const first = NC_DEFAULT_SNOOZE_MINUTES[0] ?? 10
  it('refuses a value the rule does not offer, a fraction or a missing one with bad-value', async () => {
    const h = await harness()
    for (const value of [0, -5, 1.5, NC_SNOOZE_MAX_MINUTES + 1, undefined, first + 1]) {
      expect(
        await h.run(value === undefined ? { type: 'SNOOZE' } : { type: 'SNOOZE', value }),
      ).toEqual({ ok: false, reason: 'bad-value' })
    }
    expect(await h.run({ type: 'SNOOZE', value: first })).toMatchObject({ ok: true })
    expect(h.grants).toHaveLength(1)
  })
  it('only the own choices of the rule: custom options, and none at all', async () => {
    const custom = await harness({ rule: { conditions: {}, snoozeOptions: [7, 45] } })
    expect(await custom.run({ type: 'SNOOZE', value: 45 })).toMatchObject({ ok: true })
    expect(await custom.run({ type: 'SNOOZE', value: first })).toEqual({
      ok: false,
      reason: 'bad-value',
    })
    const none = await harness({ rule: { conditions: {}, snoozeOptions: [] } })
    expect(await none.run({ type: 'SNOOZE', value: first })).toEqual({
      ok: false,
      reason: 'bad-value',
    })
    expect(none.grants).toHaveLength(0)
  })
  it('a deleted or system rule (no stored rule) is not-allowed and never reaches the snooze', async () => {
    const h = await harness({ rule: null })
    expect(await h.run({ type: 'SNOOZE', value: first })).toEqual({
      ok: false,
      reason: 'not-allowed',
    })
    expect(h.grants).toHaveLength(0)
  })
  it('an alarm rule (the snooze throws) is not-allowed', async () => {
    const h = await harness({ snoozeThrows: true })
    expect(await h.run({ type: 'SNOOZE', value: first })).toEqual({
      ok: false,
      reason: 'not-allowed',
    })
  })
})

describe('who may act', () => {
  it('another person, an ownerless target and an unreadable target are not-allowed', async () => {
    for (const owner of [
      { known: true as const, ownerUserId: 'user-2' },
      { known: true as const },
      { known: false as const, reason: 'target-not-found' },
    ]) {
      const h = await harness({ owner })
      expect(await h.run({ type: 'SNOOZE', value: 10 })).toEqual({
        ok: false,
        reason: 'not-allowed',
      })
      expect(await h.run({ type: 'DELETE' })).toEqual({ ok: false, reason: 'not-allowed' })
      expect(h.grants).toHaveLength(0)
      expect(await h.outbox.getEntry(h.entry.id)).not.toBeNull()
    }
  })
  it('the delivery id can never be 32 hex, which the phone would rewrite into dashed form', () => {
    // `ruleId:dedupRef:targetId`: always two separators, so the phone passes `n` through as is.
    expect(outboxEntryId({ ...enqueueInput() })).toMatch(/^[^:]+:[^:]+:[^:]+$/)
    expect(outboxEntryId({ ...enqueueInput() })).not.toMatch(/^[0-9a-f]{32}$/)
  })
  it('an unknown reference is unknown-notification', async () => {
    const h = await harness()
    expect(await applyPushAction(h.host, { n: 'nope', userId: 'user-1', type: 'DELETE' })).toEqual({
      ok: false,
      reason: 'unknown-notification',
    })
  })
  it('a press after the index forgot the delivery (24 h) is expired, and runs nothing', async () => {
    const h = await harness()
    let nowMs = T0
    const aged = new NcDeliveryIndex(() => nowMs)
    const ref = aged.register({
      deliveryId: h.entry.id,
      ownerUserId: 'user-1',
      cameraDeviceId: 104,
      media: [],
    })
    nowMs = T0 + DELIVERY_INDEX_TTL_MS + 1
    expect(
      await applyPushAction(
        { ...h.host, deliveryIndex: aged },
        { n: ref, userId: 'user-1', type: 'DELETE' },
      ),
    ).toEqual({ ok: false, reason: 'expired' })
    expect(await h.outbox.getEntry(h.entry.id)).not.toBeNull()
  })
  it('the internal delivery id runs nothing, even though the outbox holds that row', async () => {
    const h = await harness()
    expect(
      await applyPushAction(h.host, { n: h.entry.id, userId: 'user-1', type: 'DELETE' }),
    ).toEqual({ ok: false, reason: 'unknown-notification' })
    expect(await h.outbox.getEntry(h.entry.id)).not.toBeNull()
  })
})

describe('DELETE', () => {
  it('removes the delivery record, and a second press is unknown-notification', async () => {
    const h = await harness()
    expect(await h.outbox.getEntry(h.entry.id)).not.toBeNull()
    expect(await h.run({ type: 'DELETE' })).toEqual({ ok: true })
    expect(await h.outbox.getEntry(h.entry.id)).toBeNull()
    expect(h.outbox.pendingCount()).toBe(0)
    expect(await h.run({ type: 'DELETE' })).toEqual({ ok: false, reason: 'unknown-notification' })
  })
})

describe('what the hub does not serve yet', () => {
  it('POSTPONE, MARK_AS_READ and OPEN_NOTIFICATION are not-allowed and leave the record', async () => {
    const h = await harness()
    for (const type of ['POSTPONE', 'MARK_AS_READ', 'OPEN_NOTIFICATION'] as const) {
      expect(await h.run({ type, value: 60 })).toEqual({ ok: false, reason: 'not-allowed' })
    }
    expect(await h.outbox.getEntry(h.entry.id)).not.toBeNull()
  })
})
