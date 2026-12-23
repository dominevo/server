/**
 * planning#1505 — the refused-row queue as the centre wires it: a store that is down for a couple
 * of seconds still lands the row, the outcome of a rule never lists a refused target as reached,
 * a late landing never lowers the cooldown stamp, and a shutdown says what it still held ONCE.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  boot,
  DEVICE,
  event,
  type Harness,
  makeHarness,
  outboxIds,
  rule,
  T0,
} from './grouped-harness.js'
import { makeNcRecords, withNcFaults } from './support/nc-test-deps.js'

const TARGETS = [
  { id: 'tgt-1', addonId: 'notifiers', name: 'phone', kind: 'ntfy', enabled: true },
  { id: 'tgt-2', addonId: 'notifiers', name: 'tablet', kind: 'ntfy', enabled: true },
]

function downFor(state: { down: boolean }): Harness {
  return makeHarness({
    targets: TARGETS,
    world: withNcFaults(makeNcRecords(), {
      write: (kind) => (kind === 'outbox' && state.down ? 'hub busy' : null),
    }),
  })
}

describe('the refused-row queue wiring (planning#1505)', () => {
  let h: Harness
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })
  afterEach(async () => {
    await h.center.stop()
    vi.useRealTimers()
  })

  it('a store busy for 2 seconds still lands the row, under one id', async () => {
    const state = { down: true }
    h = downFor(state)
    await boot(h, rule({ groupingSec: undefined }))
    h.center.onObjectEventPersisted(event({ trackId: 'trk-1' }))
    await h.settle()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(outboxIds(h.world)).toHaveLength(0)
    state.down = false
    await vi.advanceTimersByTimeAsync(2_000)
    expect(outboxIds(h.world)).toHaveLength(1)
    expect(h.linesOf('notification row refused by the notification queue — not enqueued')).toEqual(
      [],
    )
  })

  it('a refused target is not reported as reached by the rule outcome', async () => {
    let writes = 0
    h = makeHarness({
      targets: TARGETS,
      world: withNcFaults(makeNcRecords(), {
        write: (kind) => {
          if (kind !== 'outbox') return null
          writes += 1
          return writes === 1 ? 'hub busy' : null
        },
      }),
    })
    const ruleId = await boot(
      h,
      rule({ groupingSec: undefined, targets: [{ targetId: 'tgt-1' }, { targetId: 'tgt-2' }] }),
    )
    const result = await h.center.injectTestEvent({
      ...(await import('../rule-test-plan.js')).planRuleTest({
        rule: await ruleOf(h, ruleId),
        now: T0,
        fallbackDeviceId: DEVICE,
      }).input,
      still: 'none' as const,
    })
    expect(result.outcomes[0]?.targetIds).toEqual(['tgt-2'])
  })

  it('a row that lands late never lowers the cooldown stamp a newer event set', async () => {
    let writes = 0
    h = makeHarness({
      world: withNcFaults(makeNcRecords(), {
        write: (kind) => {
          if (kind !== 'outbox') return null
          writes += 1
          return writes === 1 ? 'hub busy' : null
        },
      }),
    })
    await boot(h, rule({ groupingSec: undefined }))
    h.setNow(T0)
    h.center.onObjectEventPersisted(event({ trackId: 'trk-1', timestamp: T0 }))
    await h.settle()
    h.setNow(T0 + 30_000)
    h.center.onObjectEventPersisted(event({ trackId: 'trk-2', timestamp: T0 + 30_000 }))
    await h.settle()
    expect(outboxIds(h.world)).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(outboxIds(h.world)).toHaveLength(2)
    // 40 s after the newer event, 70 s after the older one: the 60 s cooldown still holds.
    h.setNow(T0 + 70_000)
    h.center.onObjectEventPersisted(event({ trackId: 'trk-3', timestamp: T0 + 70_000 }))
    await h.settle()
    expect(outboxIds(h.world)).toHaveLength(2)
  })

  it('a shutdown says what it still held once, and never as a failed row', async () => {
    const state = { down: true }
    h = downFor(state)
    await boot(h, rule({ groupingSec: undefined }))
    h.center.onObjectEventPersisted(event({ trackId: 'trk-1' }))
    await h.settle()
    await h.center.stop()
    await vi.advanceTimersByTimeAsync(70_000)
    expect(
      h.linesOf('notification queue stopped with refused rows still held — not written'),
    ).toHaveLength(1)
    expect(h.linesOf('notification row refused by the notification queue — not enqueued')).toEqual(
      [],
    )
  })
})

async function ruleOf(h: Harness, ruleId: string) {
  const { rule: stored } = await h.center.buildProvider().getRule({ ruleId })
  if (stored === null) throw new Error('rule not stored')
  return stored
}
