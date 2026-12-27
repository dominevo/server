/**
 * Digest rows written before the shared engine (D1291) keep their meaning: what was sent is not
 * sent again, what was owed is still owed, and to the same targets. The rows are spelled out here
 * as they are on disk, so a renamed field or key fails.
 */
import { describe, expect, it } from 'vitest'
import type { DigestRuleBody } from '../digest/digest-rule.js'
import { DAY, digestWorld, MIN, sentTo, W0 } from './support/digest-world.js'

const ROW: DigestRuleBody = {
  ownerUserId: 'ann',
  name: 'Morning',
  enabled: true,
  config: {
    horizonDays: 7,
    deliverEmpty: false,
    schedule: {
      windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 419, endMinute: 420 }],
      timezone: 'UTC',
    },
    targetIds: ['phone', 'chat'],
    priority: 3,
    laterSetting: 'kept',
  },
  rev: 4,
  createdAt: 1,
  updatedAt: 2,
}

describe('a digest row stored before the update', () => {
  it('sent today: nothing leaves again, and the row stays as it was', async () => {
    const w = await digestWorld()
    const row = await w.store.create('r1', { ...ROW, generatedAt: W0, lastSentAt: W0 + 1 })
    await w.producer().tick()
    expect(w.raised).toEqual([])
    expect(await w.store.get('r1')).toEqual(row)
  })

  it('sent yesterday: today it leaves, and only the notes of the producer change', async () => {
    const w = await digestWorld()
    await w.store.create('r1', { ...ROW, generatedAt: W0 - DAY, lastSentAt: W0 - DAY + 1 })
    await w.producer().tick()
    expect(sentTo(w)).toEqual(['phone', 'chat'])
    expect(await w.store.get('r1')).toEqual({
      ...ROW,
      id: 'r1',
      generatedAt: W0,
      lastSentAt: w.now,
    })
  })

  it('half sent when the hub was updated: only the target still owed gets it, same key', async () => {
    const w = await digestWorld()
    await w.store.create('r1', {
      ...ROW,
      generatedAt: W0 - DAY,
      progress: { windowEndMs: W0, firstTriedMs: W0 + 1, settledTargetIds: ['phone'] },
    })
    w.now = W0 + 20 * MIN
    await w.producer().tick()
    expect(sentTo(w)).toEqual(['chat'])
    expect(w.raised[0]?.occurrenceKey).toBe(`dig:v1:r1:${String(W0)}`)
    expect((await w.store.get('r1'))?.progress).toBeUndefined()
  })
})
