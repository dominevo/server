/**
 * planning#1557, the grouped close: a group is dropped at the close only by a silence set for
 * everybody. The group owner's own silence leaves the row to the send gate, which leaves out the
 * owner's phones alone.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { snoozedAtClose } from '../close-grouped-pass.js'
import type { NcSnoozeOwnerRead } from '../dispatcher.js'
import type { NcOutboxEnqueueInput } from '../outbox.js'
import { NcSnoozeStore } from '../snooze-store.js'
import { snoozeVerdict } from '../snooze-verdict.js'
import { rule } from './device-prune-fixtures.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const NOW = 1_800_000_000_000
const CAMERA = 101
const RULE = rule('r-close')

function entryFor(targetId: string): NcOutboxEnqueueInput {
  return {
    ruleId: RULE.id,
    targetId,
    deviceId: CAMERA,
    recordKind: 'object-event',
    recordId: 'w1',
    payload: {
      ruleName: RULE.name,
      delivery: 'immediate',
      priority: 3,
      media: 'none',
      subject: { deviceId: CAMERA, className: 'person', zones: [], timestamp: NOW },
    },
  }
}

async function coveredAtClose(
  read: NcSnoozeOwnerRead,
  window: { readonly userId: string; readonly global: boolean },
): Promise<readonly string[]> {
  const snoozes = new NcSnoozeStore({
    records: makeNcRecords().records,
    logger: makeSilentLogger(),
    now: () => NOW,
  })
  await snoozes.create({
    ...window,
    scope: 'rule',
    ruleId: RULE.id,
    durationMinutes: 30,
    summary: false,
  })
  const covered = await snoozedAtClose(
    {
      logger: makeSilentLogger(),
      isRowStopped: async () => false,
      dispatcher: { snoozeOwnerOf: async () => read },
      snoozeDecision: (input) =>
        snoozeVerdict(input, {
          activeFor: (query) => snoozes.activeFor(query),
          ruleFor: () => RULE,
        }),
      recordSnoozeSuppression: async () => undefined,
    },
    RULE,
    'w1',
    [entryFor('t')],
    ['person'],
    NOW,
  )
  return [...covered.keys()]
}

const GROUP: NcSnoozeOwnerRead = { known: true, ownerUserId: 'ann', people: ['ann', 'bob'] }
const ANNS_PHONE: NcSnoozeOwnerRead = { known: true, ownerUserId: 'ann' }

describe('snoozed at the grouped close', () => {
  it('one person’s own target is dropped by that person’s silence', async () => {
    expect(await coveredAtClose(ANNS_PHONE, { userId: 'ann', global: false })).toEqual(['t'])
  })

  it('a group is not dropped by its owner’s own silence: the others are still owed the message', async () => {
    expect(await coveredAtClose(GROUP, { userId: 'ann', global: false })).toEqual([])
  })

  it('a group is dropped by a silence set for everybody', async () => {
    expect(await coveredAtClose(GROUP, { userId: 'admin', global: true })).toEqual(['t'])
  })
})
