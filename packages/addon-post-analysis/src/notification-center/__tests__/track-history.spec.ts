/**
 * `NcOutbox.queryTrackHistory` and `getHistory({ trackIds })` (planning#1377): a track's
 * notifications come from the outbox rows by `trackId`, no second copy.
 *
 * Disarm: drop the `wanted.has(entry.trackId)` test in `queryTrackHistory` -> the first case fails;
 * make it swallow the store error -> the failure case fails.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcOutbox, type NcOutboxEnqueueInput } from '../outbox.js'
import { makeNcRecords, withNcFaults } from './support/nc-test-deps.js'

function input(trackId: string, ruleId = 'r1', deviceId = 7): NcOutboxEnqueueInput {
  return {
    ruleId,
    targetId: 'tgt',
    deviceId,
    recordKind: 'object-event',
    recordId: `ev-${trackId}`,
    trackId,
    payload: {
      ruleName: 'person rule',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      subject: {
        deviceId,
        trackId,
        eventId: `ev-${trackId}`,
        className: 'person',
        confidence: 0.9,
        zones: [],
        timestamp: 1_000,
      },
    },
  }
}

function outboxOver(world: ReturnType<typeof makeNcRecords>['records']): NcOutbox {
  return new NcOutbox({
    records: world,
    logger: makeSilentLogger(),
    deliver: async () => ({ ok: true }),
    now: () => 100_000,
    maxAttempts: 1,
  })
}

describe('NcOutbox.queryTrackHistory', () => {
  it('answers only the rows of the asked tracks on the asked camera', async () => {
    const world = makeNcRecords()
    const outbox = outboxOver(world.records)
    await outbox.enqueue([
      input('piece-a'),
      input('other'),
      input('piece-b', 'r2'),
      input('piece-a', 'r1', 8),
    ])
    const read = await outbox.queryTrackHistory(7, ['piece-a', 'piece-b'])
    expect(read.truncated).toBe(false)
    expect(read.oldestScanned).toBe(100_000)
    expect(read.entries.map((r) => `${r.ruleId}:${r.trackId}`).sort()).toEqual([
      'r1:piece-a',
      'r2:piece-b',
    ])
  })

  it('throws when the store fails, never an empty list', async () => {
    const world = makeNcRecords()
    const failing = outboxOver(withNcFaults(world, { read: () => 'store down' }).records)
    await expect(failing.queryTrackHistory(7, ['piece-a'])).rejects.toThrow('store down')
  })
})
