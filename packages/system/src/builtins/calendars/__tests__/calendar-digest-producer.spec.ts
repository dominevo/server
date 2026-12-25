/**
 * The calendar digest producer (planning#1452): one digest per window and target, over a restart,
 * a failed read and an edit, and never an "empty" one because a calendar could not be read.
 */
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type CalendarPerson } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  CONFIG,
  DAY,
  digestBodyRow,
  digestWorld,
  type DigestWorld,
  HOUR,
  MIN,
  mute,
  person,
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

  it('a stored digest with no target sends nothing, and says so', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow({ config: { ...CONFIG, targetIds: [] } }))
    await w.producer().tick()
    expect(w.raised).toEqual([])
    expect(w.logger.lines.join()).toMatch(/not sent: its stored settings.*targetIds/)
  })

  it('a digest whose chosen targets are all switched off or gone is sent to nobody else', async () => {
    const w = await digestWorld()
    w.hub.targets = w.hub.targets.map((t) => (t.id === 'phone' ? { ...t, enabled: false } : t))
    await w.store.create(
      'r1',
      digestBodyRow({ config: { ...CONFIG, targetIds: ['phone', 'deleted'] } }),
    )
    await w.producer().tick()
    expect(w.raised).toEqual([])
    expect(w.logger.lines.join()).toMatch(/not used.*phone.*disabled/)
    expect(w.logger.lines.join()).toMatch(/not used.*deleted.*deleted/)
    expect((await w.store.get('r1'))?.generatedAt).toBe(W0)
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
  it('who muted the reminders still gets the digest: the mute is about reminders', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    await mute(w, 'ann', null)
    await w.producer().tick()
    expect(sentTo(w)).toEqual(['phone'])
  })

  it('whose reminder rule cannot be read still gets the digest', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    await w.corrupt('notify-user', 'ann')
    await w.producer().tick()
    expect(sentTo(w)).toEqual(['phone'])
  })

  it('while the people cannot be read: owed, not sent', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    w.failUsers = true
    const producer = w.producer()
    await producer.tick()
    expect(w.raised).toHaveLength(0)
    w.failUsers = false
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

  it.each<[string, readonly CalendarPerson[]]>([
    ['deleted', []],
    ['disabled', [person('ann', 'disabled')]],
    ['without the calendars', [person('ann', 'not-allowed')]],
  ])('%s: nothing is sent, said once per window, and the rule stays', async (_what, people) => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    w.users = people
    const producer = w.producer()
    await producer.tick()
    w.now += 2 * HOUR
    await producer.tick()
    expect(w.raised).toHaveLength(0)
    expect(w.logger.lines.filter((l) => l.includes('calendar digest not sent: its owner'))).toEqual(
      [expect.stringContaining('r1')],
    )
    expect(await w.store.get('r1')).toMatchObject({ enabled: true, generatedAt: W0 })
    w.users = [person('ann')]
    w.now = W0 + DAY + MIN
    w.events = [{ ...w.events[0]!, startMs: w.now + HOUR, endMs: w.now + 2 * HOUR }]
    await producer.tick()
    expect(w.raised).toHaveLength(1)
  })

  it('whose access cannot be told: owed, not closed', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    w.users = [person('ann', 'unknown')]
    const producer = w.producer()
    await producer.tick()
    expect(w.raised).toHaveLength(0)
    expect((await w.store.get('r1'))?.generatedAt).toBeUndefined()
    w.users = [person('ann')]
    w.now += 2 * MIN
    await producer.tick()
    expect(w.raised).toHaveLength(1)
  })
})

describe('a destination whose addon is installed and not running', () => {
  const refusedWhileStopped = (w: DigestWorld): DigestWorld['answer'] => {
    return (input) =>
      input.recipients.some((to) => to.kind === 'target' && to.targetId === 'chat') &&
      w.hub.stopped.includes('chats')
        ? { recipient: 0, status: 'refused', reason: 'unknown-target' }
        : { recipient: 0, status: 'queued', deliveryId: 'd' }
  }

  async function withStoppedChat(schedule = CONFIG.schedule): Promise<DigestWorld> {
    const w = await digestWorld()
    const config = { ...CONFIG, schedule, targetIds: ['phone', 'chat'] }
    await w.store.create('r1', digestBodyRow({ config }))
    w.answer = refusedWhileStopped(w)
    w.hub.stopped = ['chats']
    return w
  }

  it('leaves the digest owed to it alone, and gets it once the addon runs', async () => {
    const w = await withStoppedChat()
    const producer = w.producer()
    await producer.tick()
    expect((await w.store.get('r1'))?.generatedAt).toBeUndefined()
    expect(w.logger.lines.join()).toMatch(/stays owed.*chats: the addon is not running/)
    expect(w.logger.lines.join()).not.toContain('"deleted"')
    w.now += 6 * MIN
    // The hub was restarted meanwhile: what is done is in the store, not in memory.
    await w.producer().tick()
    w.hub.stopped = []
    w.now += 6 * MIN
    await producer.tick()
    await producer.tick()
    expect(sentTo(w).filter((id) => id === 'phone')).toEqual(['phone'])
    expect(sentTo(w).at(-1)).toBe('chat')
    expect((await w.store.get('r1'))?.generatedAt).toBe(W0)
  })

  it('gives up when a newer digest is due, and says who missed it and why', async () => {
    const w = await withStoppedChat()
    const producer = w.producer()
    await producer.tick()
    w.now = W0 + DAY + MIN
    w.events = w.events.map((e) => ({ ...e, startMs: e.startMs + DAY, endMs: e.endMs + DAY }))
    await producer.tick()
    expect(w.logger.lines.join('\n')).toMatch(
      /never completed.*"dropped":\["chat"\].*the addon is not running/,
    )
  })

  it('gives up after 36 hours when no newer digest is due, and says the same', async () => {
    const monday = { windows: [{ days: [1], startMinute: 419, endMinute: 420 }], timezone: 'UTC' }
    const w = await withStoppedChat(monday)
    const producer = w.producer()
    await producer.tick()
    w.now = W0 + 37 * HOUR
    await producer.tick()
    await producer.tick()
    expect(w.logger.lines.filter((l) => l.includes('"dropped":["chat"]'))).toEqual([
      expect.stringMatching(/given up.*the addon is not running/),
    ])
    expect(await w.store.get('r1')).toMatchObject({ generatedAt: W0 })
    expect((await w.store.get('r1'))?.progress).toBeUndefined()
  })
})

describe('the words of a digest', () => {
  it('are in the default language, and in every language the hub speaks', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    await w.producer().tick()
    const [sent] = w.raised
    if (sent?.translations === undefined) throw new Error('no translations')
    expect(Object.keys(sent.translations).toSorted()).toEqual([...SUPPORTED_LOCALES].toSorted())
    expect(sent.translations[DEFAULT_LOCALE]).toEqual({ title: sent.title, body: sent.body })
    expect(sent.translations['en']?.title).toBe('1 event upcoming')
    expect(sent.translations['it']?.title).toBe('1 evento in arrivo')
  })
})

describe('when it was last sent', () => {
  it('is the hand-over, and a window with nothing to send does not move it', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    await w.producer().tick()
    const sentAt = w.now
    expect((await w.store.get('r1'))?.lastSentAt).toBe(sentAt)
    w.events = []
    w.now = W0 + DAY + MIN
    await w.producer().tick()
    expect(await w.store.get('r1')).toMatchObject({ generatedAt: W0 + DAY, lastSentAt: sentAt })
  })

  it('a target that took nothing is not a send', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    w.answer = () => ({ recipient: 0, status: 'refused', reason: 'target-disabled' })
    await w.producer().tick()
    expect((await w.store.get('r1'))?.lastSentAt).toBeUndefined()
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
