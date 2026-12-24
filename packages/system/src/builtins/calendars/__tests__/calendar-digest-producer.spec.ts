/**
 * The calendar digest producer (planning#1452): one digest per window and target, over a restart,
 * a failed read and an edit, and never an "empty" one because a calendar could not be read.
 */
import { describe, expect, it } from 'vitest'
import {
  CONFIG,
  DAY,
  digestBodyRow,
  digestWorld,
  HOUR,
  MIN,
  mute,
  sentTo,
  W0,
} from './support/digest-world.js'

describe('one digest per window', () => {
  it('sends the window that closed once, and the next day the next one', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    const producer = w.producer()
    await producer.tick()
    await producer.tick()
    expect(w.raised).toHaveLength(1)
    expect(w.raised[0]?.occurrenceKey).toBe(`dig:v1:r1:${String(W0)}`)
    expect(w.raised[0]?.title).toBe('1 event upcoming')
    expect(w.raised[0]?.body).toContain('Dentist')
    expect(w.raised[0]?.notAfter).toBe(W0 + 36 * HOUR)
    w.now = W0 + DAY - MIN
    await producer.tick()
    expect(w.raised).toHaveLength(1)
    w.now = W0 + DAY + MIN
    w.events = w.events.map((e) => ({ ...e, startMs: e.startMs + DAY, endMs: e.endMs + DAY }))
    await producer.tick()
    expect(w.raised.map((r) => r.occurrenceKey)).toEqual([
      `dig:v1:r1:${String(W0)}`,
      `dig:v1:r1:${String(W0 + DAY)}`,
    ])
  })

  it('a window the notification centre was done with is not sent again', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow({ generatedAt: W0 }))
    await w.producer().tick()
    expect(w.raised).toHaveLength(0)
  })

  it('a disabled rule is not even prepared', async () => {
    const w = await digestWorld()
    const row = await w.store.create('r1', digestBodyRow({ enabled: false }))
    await w.producer().tick()
    expect(w.raised).toHaveLength(0)
    expect(await w.store.get('r1')).toEqual(row)
  })

  it('after a restart in the middle only the targets still owed are asked', async () => {
    const w = await digestWorld()
    await w.store.create(
      'r1',
      digestBodyRow({ config: { ...CONFIG, targetIds: ['phone', 'chat'] } }),
    )
    w.answer = (input) =>
      input.recipients.some((to) => to.kind === 'target' && to.targetId === 'chat')
        ? { recipient: 0, status: 'failed', error: 'disk' }
        : { recipient: 0, status: 'queued', deliveryId: 'd' }
    await w.producer().tick()
    expect(sentTo(w)).toEqual(['phone', 'chat'])
    expect((await w.store.get('r1'))?.generatedAt).toBeUndefined()
    w.answer = () => ({ recipient: 0, status: 'queued', deliveryId: 'd' })
    await w.producer().tick()
    expect(sentTo(w)).toEqual(['phone', 'chat', 'chat'])
    expect((await w.store.get('r1'))?.generatedAt).toBe(W0)
  })

  it('a rate limit leaves the digest owed until the door said to come back', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    w.answer = () => ({
      recipient: 0,
      status: 'refused',
      reason: 'rate-limited',
      retryAfterMs: 5 * MIN,
    })
    const producer = w.producer()
    await producer.tick()
    w.now += 4 * MIN
    await producer.tick()
    expect(w.raised).toHaveLength(1)
    w.answer = () => ({ recipient: 0, status: 'queued', deliveryId: 'd' })
    w.now += 2 * MIN
    await producer.tick()
    expect(w.raised).toHaveLength(2)
    expect((await w.store.get('r1'))?.generatedAt).toBe(W0)
  })
})

describe('what cannot be read is never "nothing planned"', () => {
  it.each([
    'down',
    'unread',
  ] as const)('a source that is %s leaves the digest owed', async (how) => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow({ config: { ...CONFIG, deliverEmpty: true } }))
    const producer = w.producer()
    w.source = how
    await producer.tick()
    w.now += 30 * MIN
    await producer.tick()
    expect(w.raised).toHaveLength(0)
    expect((await w.store.get('r1'))?.generatedAt).toBeUndefined()
    w.source = 'up'
    w.now += 3 * MIN
    await producer.tick()
    expect(w.raised).toHaveLength(1)
    expect(w.raised[0]?.body).toContain('Dentist')
  })

  it('an installed source that is not running yet leaves the digest owed', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow({ config: { ...CONFIG, deliverEmpty: true } }))
    w.running = false
    await w.producer().tick()
    expect(w.raised).toHaveLength(0)
    expect((await w.store.get('r1'))?.generatedAt).toBeUndefined()
  })

  it('one source missing for ten minutes: the digest leaves with the others', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    w.installed = ['src', 'other']
    const producer = w.producer()
    await producer.tick()
    expect(w.raised).toHaveLength(0)
    w.now += 11 * MIN
    await producer.tick()
    expect(w.raised).toHaveLength(1)
    expect(w.logger.lines.join('\n')).toContain('sent without the calendars that cannot be read')
  })

  it('a calendar that was read and is empty: sent only when the person wants it', async () => {
    const w = await digestWorld()
    w.events = []
    await w.store.create('quiet', digestBodyRow())
    await w.store.create('always', digestBodyRow({ config: { ...CONFIG, deliverEmpty: true } }))
    await w.producer().tick()
    expect(w.raised.map((r) => r.occurrenceKey)).toEqual([`dig:v1:always:${String(W0)}`])
    expect((await w.store.get('quiet'))?.generatedAt).toBe(W0)
  })
})

describe('the owner', () => {
  it.each<[string, number | null, number]>([
    ['until switched back on', null, W0 + MIN],
    ['at the time of the digest, and over since', W0 + 2 * HOUR, W0 + 3 * HOUR],
  ])('muted %s: that digest is not sent, now or later', async (_what, untilMs, now) => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    await mute(w, 'ann', untilMs)
    w.now = now
    await w.producer().tick()
    expect(w.raised).toHaveLength(0)
    expect((await w.store.get('r1'))?.generatedAt).toBe(W0)
  })

  it('a mute that ended before the digest stops nothing', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    await mute(w, 'ann', W0 - MIN)
    await w.producer().tick()
    expect(w.raised).toHaveLength(1)
  })

  it.each(['failReminderRule', 'failUsers'] as const)('%s: owed, not sent', async (flag) => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    w[flag] = true
    const producer = w.producer()
    await producer.tick()
    expect(w.raised).toHaveLength(0)
    w[flag] = false
    w.now += 2 * MIN
    await producer.tick()
    expect(w.raised).toHaveLength(1)
  })

  it("another person's target is left out for a person who is not an administrator", async () => {
    const w = await digestWorld()
    const config = { ...CONFIG, targetIds: ['bobs', 'phone'] }
    await w.store.create('r1', digestBodyRow({ config }))
    await w.store.create('r2', digestBodyRow({ config, ownerUserId: 'root' }))
    await w.producer().tick()
    expect(sentTo(w)).toEqual(['phone', 'bobs', 'phone'])
  })

  it('a deleted person gets nothing', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow({ ownerUserId: 'gone' }))
    await w.producer().tick()
    expect(w.raised).toHaveLength(0)
  })
})

describe('a rule that changes while its digest is prepared', () => {
  it('goes out as it is after the change, once', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    const producer = w.producer()
    w.duringRead = async () => {
      w.duringRead = async () => {}
      await w.store.update('r1', (r) => ({
        ...r,
        rev: r.rev + 1,
        config: { ...CONFIG, targetIds: ['chat'] },
      }))
    }
    await producer.tick()
    expect(w.raised).toHaveLength(0)
    await producer.tick()
    expect(sentTo(w)).toEqual(['chat'])
  })

  it('deleted meanwhile: nothing goes out', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    w.duringRead = async () => {
      await w.store.remove('r1', w.now)
    }
    await w.producer().tick()
    expect(w.raised).toHaveLength(0)
  })

  it('a row that cannot be read stops only itself', async () => {
    const w = await digestWorld()
    await w.corrupt('digest-rules', 'bad')
    await w.store.create('r1', digestBodyRow())
    await w.producer().tick()
    expect(w.raised).toHaveLength(1)
    expect(w.logger.lines.join('\n')).toContain('its stored rule cannot be read')
  })
})
