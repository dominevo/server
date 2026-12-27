/** One message per window and target, over restarts, clock changes, failures and edits (D1291). */
import { describe, expect, it } from 'vitest'
import {
  DAY,
  HOUR,
  MIN,
  rule,
  sendAt,
  summaryWorld,
  W0,
  type SummaryWorld,
  type TestRule,
} from './support/summary-world.js'

const targetsOf = (w: SummaryWorld): string[] => w.sent.map((delivery) => delivery.targetId)
const stored = (w: SummaryWorld, id = 'r1'): TestRule | undefined => w.rows.get(id)
const failed = { kind: 'owed', why: 'not-stored', detail: 'disk', retryMs: MIN } as const

describe('a window that closed', () => {
  it('is sent once, with a key that names the rule and the window', async () => {
    const w = summaryWorld(rule())
    const engine = w.engine()
    await engine.tick()
    w.now += 5 * MIN
    await engine.tick()
    await w.engine().tick()
    expect(w.sent.map((d) => [d.occurrenceKey, d.targetId, d.message, d.notAfter])).toEqual([
      [`rel:v1:r1:${String(W0)}`, 'phone', 'hello', W0 + 36 * HOUR],
    ])
    expect(stored(w)).toMatchObject({ generatedAt: W0, lastSentAt: W0 + MIN })
    expect(stored(w)?.progress).toBeUndefined()
    expect(w.said('handed over')[0]?.extras.meta).toEqual({
      ruleId: 'r1',
      windowEndMs: W0,
      items: 2,
      targets: 1,
    })
  })

  it('two passes at the same time send it once', async () => {
    const w = summaryWorld(rule())
    const engine = w.engine()
    await Promise.all([engine.tick(), engine.tick()])
    expect(targetsOf(w)).toEqual(['phone'])
  })

  it('a rule switched off sends nothing', async () => {
    const w = summaryWorld(rule({ enabled: false }))
    await w.engine().tick()
    expect(w.sent).toEqual([])
    expect(w.lines).toEqual([])
  })

  it('a rule with no recipient sends nothing to anybody, and says so once', async () => {
    const w = summaryWorld(rule({ targetIds: [] }))
    const engine = w.engine()
    await engine.tick()
    await engine.tick()
    expect(w.sent).toEqual([])
    expect(w.said('cannot be used')).toHaveLength(1)
  })

  it('before the floor of the rule it is not owed', async () => {
    const w = summaryWorld(rule({ createdAt: W0 + 30_000 }))
    const engine = w.engine({ floorMs: ({ createdAt }) => createdAt })
    await engine.tick()
    expect(w.sent).toEqual([])
    w.now = W0 + DAY + MIN
    await engine.tick()
    expect(w.sent.map((d) => d.window.endMs)).toEqual([W0 + DAY])
  })
})

describe('a hub that stops', () => {
  it('in the middle of a window: only the targets still owed are asked', async () => {
    const w = summaryWorld(rule({ targetIds: ['phone', 'chat'] }))
    w.answer = (id) => (id === 'chat' ? failed : { kind: 'settled' })
    await w.engine().tick()
    expect(stored(w)?.progress?.settledTargetIds).toEqual(['phone'])
    w.answer = () => ({ kind: 'settled' })
    await w.engine().tick()
    expect(targetsOf(w)).toEqual(['phone', 'chat', 'chat'])
    expect(stored(w)?.generatedAt).toBe(W0)
  })

  it('over the send time: the window is sent when it is back within the lookback', async () => {
    const w = summaryWorld(rule({ generatedAt: W0 - DAY }))
    w.now = W0 + 9 * HOUR
    await w.engine().tick()
    expect(w.sent.map((d) => d.window.endMs)).toEqual([W0])
  })

  it('for longer than the lookback: the window is not sent, and that is said once', async () => {
    const monday = {
      windows: [{ days: [1], startMinute: 1139, endMinute: 1140 }],
      timezone: 'UTC',
    }
    const w = summaryWorld(rule({ schedule: monday, generatedAt: W0 - 7 * DAY }))
    w.now = W0 + 3 * DAY
    await w.engine().tick()
    await w.engine().tick()
    expect(w.sent).toEqual([])
    expect(w.said('missed').map((line) => [line.level, line.extras.meta])).toEqual([
      ['warn', { ruleId: 'r1', windowEndMs: W0, lateMs: 3 * DAY }],
    ])
    expect(stored(w)).toMatchObject({ generatedAt: W0 })
  })

  it('a window from before the rule existed was not missed', async () => {
    const monday = {
      windows: [{ days: [1], startMinute: 1139, endMinute: 1140 }],
      timezone: 'UTC',
    }
    const w = summaryWorld(rule({ schedule: monday, createdAt: W0 + DAY }))
    w.now = W0 + 3 * DAY
    await w.engine().tick()
    expect(w.lines).toEqual([])
  })
})

describe('a clock change', () => {
  async function passes(w: SummaryWorld, fromMs: number, toMs: number): Promise<void> {
    const engine = w.engine()
    for (w.now = fromMs; w.now <= toMs; w.now += 10 * MIN) await engine.tick()
  }

  it('a send time in the hour that is repeated is sent once', async () => {
    const back = Date.UTC(2026, 9, 25, 1)
    const w = summaryWorld(
      rule({ schedule: sendAt(2, 30, 'Europe/Berlin'), generatedAt: back - DAY }),
    )
    await passes(w, back - HOUR, back + 2 * HOUR)
    expect(targetsOf(w)).toEqual(['phone'])
  })

  it('what is owed over the repeated hour goes to each target once', async () => {
    const back = Date.UTC(2026, 9, 25, 1)
    const w = summaryWorld(
      rule({
        schedule: sendAt(2, 30, 'Europe/Berlin'),
        generatedAt: back - DAY,
        targetIds: ['phone', 'chat'],
      }),
    )
    w.answer = (id) => (id === 'chat' && w.now < back + HOUR ? failed : { kind: 'settled' })
    await passes(w, back - HOUR, back + 2 * HOUR)
    expect(targetsOf(w).filter((id) => id === 'phone')).toEqual(['phone'])
    expect(stored(w)?.generatedAt).toBe(back - 30 * MIN)
  })

  it('a send time in the hour that is skipped is sent that day too', async () => {
    const jump = Date.UTC(2026, 2, 29, 1)
    const w = summaryWorld(
      rule({
        schedule: sendAt(2, 30, 'Europe/Berlin'),
        generatedAt: jump - DAY + 30 * MIN,
        createdAt: 1,
      }),
    )
    await passes(w, jump - HOUR, jump + 2 * HOUR)
    expect(w.sent.map((d) => d.window.endMs)).toEqual([jump])
  })
})

describe('what does not work the first time', () => {
  it('a target that could not take it is tried again when it said, and the other is not', async () => {
    const w = summaryWorld(rule({ targetIds: ['phone', 'chat'] }))
    w.answer = (id) => (id === 'phone' ? { ...failed, retryMs: 5 * MIN } : { kind: 'settled' })
    const engine = w.engine()
    await engine.tick()
    w.now += 4 * MIN
    await engine.tick()
    expect(targetsOf(w)).toEqual(['phone', 'chat'])
    w.answer = () => ({ kind: 'settled' })
    w.now += 2 * MIN
    await engine.tick()
    expect(targetsOf(w)).toEqual(['phone', 'chat', 'phone'])
    expect(w.said('stays owed')).toHaveLength(1)
    expect(w.said('it was owed to')).toHaveLength(1)
    expect(stored(w)?.generatedAt).toBe(W0)
  })

  it('it is given up at the end of the lookback, and who missed it is named', async () => {
    const monday = {
      windows: [{ days: [1], startMinute: 1139, endMinute: 1140 }],
      timezone: 'UTC',
    }
    const w = summaryWorld(rule({ schedule: monday, targetIds: ['phone', 'chat'] }))
    w.answer = (id) => (id === 'chat' ? failed : { kind: 'settled' })
    const engine = w.engine()
    for (; w.now <= W0 + 37 * HOUR; w.now += HOUR) await engine.tick()
    const tries = w.sent.length
    await engine.tick()
    expect(w.sent).toHaveLength(tries)
    expect(w.said('given up').map((line) => line.extras.meta?.['missed'])).toEqual([
      [{ targetId: 'chat', reason: 'not-stored', detail: 'disk' }],
    ])
    expect(w.said('missed: ')).toEqual([])
    expect(stored(w)?.generatedAt).toBe(W0)
  })

  it('a window that could never even be prepared is given up in the log too', async () => {
    const monday = {
      windows: [{ days: [1], startMinute: 1139, endMinute: 1140 }],
      timezone: 'UTC',
    }
    const w = summaryWorld(rule({ schedule: monday }))
    const engine = w.engine({ accessOf: () => ({ kind: 'unknown', why: 'nobody can say' }) })
    await engine.tick()
    w.now = W0 + 37 * HOUR
    await engine.tick()
    expect(w.said('given up').map((line) => line.extras.meta?.['missed'])).toEqual([
      [{ targetId: 'phone', reason: 'not-known', detail: 'nobody can say' }],
    ])
    expect(stored(w)?.generatedAt).toBe(W0)
  })

  it('content that cannot be read is not an empty window', async () => {
    const w = summaryWorld(rule())
    const engine = w.engine()
    w.build = async () => ({ kind: 'unread', why: 'the source is down' })
    await engine.tick()
    w.build = async () => Promise.reject(new Error('boom'))
    w.now += 3 * MIN
    await engine.tick()
    expect(w.sent).toEqual([])
    expect(stored(w)?.generatedAt).toBeUndefined()
    expect(w.said('stays owed').map((line) => line.extras.meta?.['why'])).toEqual([
      'the source is down',
      'failed: boom',
    ])
  })

  it('an empty window is closed with its reason, and nothing is sent', async () => {
    const w = summaryWorld(rule())
    w.build = async () => ({ kind: 'nothing', why: 'nothing new' })
    await w.engine().tick()
    expect(w.sent).toEqual([])
    expect(w.said('not sent: nothing new')).toHaveLength(1)
    expect(stored(w)).toMatchObject({ generatedAt: W0 })
    expect(stored(w)?.lastSentAt).toBeUndefined()
  })

  it('a failure of one rule does not stop the next', async () => {
    const w = summaryWorld(rule(), rule({ id: 'r2' }))
    const build = w.build
    let calls = 0
    w.build = async () => {
      calls += 1
      if (calls === 1) throw new Error('boom')
      return build()
    }
    await w.engine().tick()
    expect(w.sent.map((d) => d.rule.id)).toEqual(['r2'])
  })

  it('people that cannot be read: said once, and everything stays owed', async () => {
    const w = summaryWorld(rule())
    const { people } = w
    w.people = async () => Promise.reject(new Error('people are down'))
    const engine = w.engine()
    await engine.tick()
    w.now += MIN
    await engine.tick()
    expect(w.lines).toHaveLength(1)
    w.people = people
    w.now += MIN
    await engine.tick()
    expect(targetsOf(w)).toEqual(['phone'])
  })

  it('a hand-over that could not be noted is asked again under the same key', async () => {
    const w = summaryWorld(rule())
    const engine = w.engine()
    w.beforeNote = () => {
      if (w.sent.length === 1) throw new Error('disk')
    }
    await engine.tick()
    expect(stored(w)?.generatedAt).toBeUndefined()
    w.beforeNote = () => {}
    w.now += 2 * MIN
    await engine.tick()
    expect(new Set(w.sent.map((d) => d.occurrenceKey)).size).toBe(1)
    expect(stored(w)?.generatedAt).toBe(W0)
  })
})

describe('a rule that changes', () => {
  it('after its window was sent does not send that window again', async () => {
    const w = summaryWorld(rule())
    const engine = w.engine()
    await engine.tick()
    const sentRule = stored(w)
    if (sentRule === undefined) throw new Error('no rule')
    w.rows.set('r1', { ...sentRule, rev: 2, targetIds: ['chat', 'phone'] })
    w.now += MIN
    await engine.tick()
    expect(targetsOf(w)).toEqual(['phone'])
  })

  it('while it is prepared is looked at again before anything leaves', async () => {
    const w = summaryWorld(rule())
    const { build } = w
    w.build = async () => {
      w.rows.set('r1', { ...rule({ rev: 2, targetIds: ['chat'] }) })
      w.build = build
      return build()
    }
    const engine = w.engine()
    await engine.tick()
    expect(w.sent).toEqual([])
    await engine.tick()
    expect(targetsOf(w)).toEqual(['chat'])
  })

  it('deleted while it is prepared sends nothing', async () => {
    const w = summaryWorld(rule())
    const { build } = w
    w.build = async () => {
      w.rows.delete('r1')
      return build()
    }
    await w.engine().tick()
    expect(w.sent).toEqual([])
  })

  it('whose owner is gone is closed unsent, once', async () => {
    const w = summaryWorld(rule({ ownerUserId: 'nobody' }))
    const engine = w.engine()
    await engine.tick()
    w.now += HOUR
    await engine.tick()
    expect(w.sent).toEqual([])
    expect(w.said('not sent: its owner no longer exists')).toHaveLength(1)
    expect(stored(w)?.generatedAt).toBe(W0)
  })
})

describe('destinations and devices', () => {
  it("another person's destination is only for an administrator", async () => {
    const w = summaryWorld(
      rule({ targetIds: ['bobs'] }),
      rule({ id: 'r2', ownerUserId: 'root', targetIds: ['bobs'] }),
    )
    await w.engine().tick()
    expect(w.sent.map((d) => d.rule.id)).toEqual(['r2'])
    expect(w.said('is not used')[0]?.extras.meta).toMatchObject({
      targetId: 'bobs',
      reason: 'not-allowed',
    })
  })

  it('every line of a rule about a device carries the device', async () => {
    const w = summaryWorld(rule({ deviceId: 7, targetIds: ['phone', 'chat', 'gone'] }))
    w.answer = (id) => (id === 'chat' ? failed : { kind: 'settled', why: 'too-late' })
    const engine = w.engine({ deviceIdOf: ({ deviceId }) => deviceId })
    await engine.tick()
    w.now = W0 + DAY + MIN
    await engine.tick()
    expect(w.lines.length).toBeGreaterThan(4)
    expect(w.lines.map((line) => line.extras.tags)).toEqual(w.lines.map(() => ({ deviceId: 7 })))
  })
})
