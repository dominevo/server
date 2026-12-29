/**
 * The calendar digest producer (planning#1452): one digest per window and target, over a restart,
 * a failed read and an edit, and never an "empty" one because a calendar could not be read.
 */
import {
  DEFAULT_LOCALE,
  closedNotificationText,
  judgeNotificationBlocks,
  notificationBlocksClosed,
  SUPPORTED_LOCALES,
  type CalendarEvent,
  type CalendarPerson,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { readDigestCalendars } from '../digest/digest-read.js'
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

type Producer = ReturnType<DigestWorld['producer']>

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

  it('is kept in front only when its person chose so (planning#1636)', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    await w.store.create('r2', digestBodyRow({ delivery: { keepInFrontMin: 1 } }))
    await w.producer().tick()
    expect(w.raised.map((r) => r.keepInFront)).toEqual([undefined, { minutes: 1 }])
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
    expect(w.logger.lines.join()).toMatch(/not used.*phone.*switched-off/)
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
      /never completed.*"missed":\[\{"targetId":"chat","reason":"not-seen".*the addon is not running/,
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
    expect(w.logger.lines.filter((l) => l.includes('"missed":[{"targetId":"chat"'))).toEqual([
      expect.stringMatching(/given up.*the addon is not running/),
    ])
    expect(await w.store.get('r1')).toMatchObject({ generatedAt: W0 })
    expect((await w.store.get('r1'))?.progress).toBeUndefined()
  })

  const linesOf = (w: DigestWorld, what: string): string[] =>
    w.logger.lines.filter((line) => line.includes(what))

  async function tries(w: DigestWorld, producer: Producer, count: number): Promise<void> {
    for (let i = 0; i < count; i += 1) {
      w.now += 6 * MIN
      await producer.tick()
    }
  }

  it('is logged when it becomes owed, when the reason changes and when it is settled, not at every try', async () => {
    const w = await withStoppedChat()
    const row = await w.store.get('r1')
    await w.store.update('r1', (r) => ({
      ...r,
      config: { ...row?.config, targetIds: ['phone', 'chat', 'bobs'] },
    }))
    const producer = w.producer()
    await producer.tick()
    await tries(w, producer, 5)
    expect(linesOf(w, 'stays owed')).toHaveLength(1)
    expect(linesOf(w, 'is not used')).toEqual([expect.stringContaining('"bobs"')])
    w.hub.stopped = []
    w.hub.silent = ['chats']
    await tries(w, producer, 3)
    expect(linesOf(w, 'stays owed')).toHaveLength(2)
    w.hub.silent = []
    w.hub.stopped = ['chats']
    await tries(w, producer, 3)
    expect(linesOf(w, 'stays owed')).toHaveLength(3)
    w.hub.stopped = []
    await tries(w, producer, 2)
    expect(linesOf(w, 'it was owed to')).toEqual([expect.stringContaining('"targetId":"chat"')])
    expect(linesOf(w, 'stays owed')).toHaveLength(3)
    expect(linesOf(w, 'is not used')).toHaveLength(1)
  })

  it('targets that cannot be read at all are said once, and nothing is sent unseen', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    w.failTargets = true
    const producer = w.producer()
    await producer.tick()
    await tries(w, producer, 4)
    expect(w.logger.lines).toEqual([expect.stringContaining('targets are down')])
    expect(w.raised).toEqual([])
    w.failTargets = false
    await tries(w, producer, 2)
    expect(sentTo(w)).toEqual(['phone'])
  })

  it('the last event passes meanwhile: the log names who missed the digest and why', async () => {
    const w = await withStoppedChat()
    const producer = w.producer()
    await producer.tick()
    w.now = W0 + 5 * HOUR
    await producer.tick()
    expect(linesOf(w, 'given up: nothing planned')).toEqual([
      expect.stringMatching(
        /^warn .*"missed":\[\{"targetId":"chat","reason":"not-seen","detail":"chats: the addon is not running"\}\]/,
      ),
    ])
    expect(linesOf(w, 'not sent: nothing planned')).toEqual([])
    expect((await w.store.get('r1'))?.generatedAt).toBe(W0)
  })

  it('the last event passes after a restart: who missed it is still named', async () => {
    const w = await withStoppedChat()
    await w.producer().tick()
    w.now = W0 + 5 * HOUR
    await w.producer().tick()
    expect(linesOf(w, 'given up: nothing planned')).toEqual([
      expect.stringContaining('"missed":[{"targetId":"chat","reason":"not-known"'),
    ])
  })

  it('a digest that only waited for its calendars missed nobody when they turn out empty', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    const producer = w.producer()
    w.source = 'down'
    await producer.tick()
    w.source = 'up'
    w.events = []
    await tries(w, producer, 1)
    expect(linesOf(w, 'given up')).toEqual([])
    expect(linesOf(w, 'not sent: nothing planned')).toHaveLength(1)
  })

  it('its owner loses the calendars meanwhile: who missed the digest is named', async () => {
    const w = await withStoppedChat()
    const producer = w.producer()
    await producer.tick()
    w.users = [person('ann', 'not-allowed')]
    await tries(w, producer, 1)
    expect(linesOf(w, 'given up: its owner may not see')).toEqual([
      expect.stringContaining('"missed":[{"targetId":"chat"'),
    ])
  })

  it('one that is switched off beside it keeps its own reason to the end', async () => {
    const w = await withStoppedChat()
    w.hub.targets = w.hub.targets.map((t) => (t.id === 'phone' ? { ...t, enabled: false } : t))
    const producer = w.producer()
    await producer.tick()
    w.now = W0 + 37 * HOUR
    await producer.tick()
    const [line] = linesOf(w, '"missed"')
    expect(line).toContain('{"targetId":"phone","reason":"switched-off"}')
    expect(line).toContain('{"targetId":"chat","reason":"not-seen"')
  })

  it('one the send door calls switched off is logged as that', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    w.answer = () => ({ recipient: 0, status: 'refused', reason: 'target-disabled' })
    await w.producer().tick()
    expect(linesOf(w, 'cannot be used')).toEqual([
      expect.stringContaining('"reason":"switched-off"'),
    ])
  })
})

describe('the destination of another person, stored by a former administrator', () => {
  async function withBobs(isAdmin: boolean): Promise<DigestWorld> {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow({ config: { ...CONFIG, targetIds: ['bobs'] } }))
    w.users = [{ ...person('ann'), isAdmin }]
    return w
  }

  it('an addon that starts between the check and the send does not let it through', async () => {
    const w = await withBobs(false)
    // Our read finds the addon stopped, so nobody can say whose target it is. The send door reads
    // a moment later, finds it running, and would queue: it does not know who may use a target.
    w.hub.stopped = ['x']
    const producer = w.producer()
    await producer.tick()
    expect(sentTo(w)).toEqual([])
    w.hub.stopped = []
    w.now += 6 * MIN
    await producer.tick()
    expect(sentTo(w)).toEqual([])
    expect(w.logger.lines.join()).toMatch(/not used.*bobs.*not-allowed/)
  })

  it('an administrator demoted while the calendars are read is not one when it is sent', async () => {
    const w = await withBobs(true)
    w.duringRead = async () => {
      w.users = [person('ann')]
    }
    await w.producer().tick()
    expect(sentTo(w)).toEqual([])
  })

  it('while it cannot be read whether the owner is an administrator it stays owed', async () => {
    const w = await withBobs(true)
    w.duringRead = async () => {
      w.failUsers = true
    }
    const producer = w.producer()
    await producer.tick()
    expect(sentTo(w)).toEqual([])
    expect(w.logger.lines.join()).toMatch(/stays owed.*owner-not-checked/)
    w.failUsers = false
    w.duringRead = async () => {}
    w.now += 6 * MIN
    await producer.tick()
    expect(sentTo(w)).toEqual(['bobs'])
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
    expect(sent.translations[DEFAULT_LOCALE]).toMatchObject({ title: sent.title, body: sent.body })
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

describe('a digest drawn (planning#1607)', () => {
  const event = (patch: Partial<CalendarEvent>): CalendarEvent => ({
    id: 'e',
    calendarId: 'work',
    title: 'Shift',
    startMs: W0 + 3 * HOUR,
    endMs: W0 + 4 * HOUR,
    ...patch,
  })
  /** The words and the list of the one digest raised, in English. */
  async function sentWith(events: readonly CalendarEvent[]) {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    w.events = events
    await w.producer().tick()
    const words = w.raised[0]?.translations?.['en']
    const block = words?.blocks?.[0]
    return {
      w,
      body: words?.body ?? '',
      sections: block?.kind === 'list' ? block.sections : [],
      blocks: words?.blocks,
    }
  }

  it('is a section a day, a row an event, in the colour of its calendar', async () => {
    const { sections, blocks } = await sentWith([
      event({ location: 'Office' }),
      event({
        id: 'f',
        title: 'Bins',
        allDay: true,
        startMs: Date.UTC(2026, 5, 3),
        endMs: Date.UTC(2026, 5, 4),
      }),
    ])
    expect(sections).toMatchObject([
      {
        title: expect.stringMatching(/^Today/),
        count: 1,
        rows: [{ title: 'Shift', detail: 'Office', color: '#112233' }],
      },
      { title: 'In 2 days (Wed, Jun 3)', rows: [{ title: 'Bins', value: 'All day' }] },
    ])
    expect(judgeNotificationBlocks(blocks).ok).toBe(true)
  })

  it('says its first events on a closed phone: its body is only the list in words', async () => {
    const { w, blocks } = await sentWith([
      event({}),
      event({ id: 'f', title: 'Bins', startMs: W0 + 2 * DAY, endMs: W0 + 2 * DAY + HOUR }),
    ])
    expect(w.raised[0]?.bodyRepeatsContent).toBe(true)
    const closed = notificationBlocksClosed(blocks ?? [])
    // The date in brackets has no room there, the words have.
    expect(closed.body).toMatch(/^\d\d:\d\d [AP]M Shift\nIn 2 days \d\d:\d\d [AP]M Bins$/)
    const title = w.raised[0]?.translations?.['en']?.title
    // The title holds the number already.
    expect(closedNotificationText(title, closed).title).toBe('2 events upcoming')
  })

  it('draws every event, where the words stop at forty', async () => {
    const { body, sections } = await sentWith(
      Array.from({ length: 60 }, (_, i) => event({ id: `e${i}`, title: `Shift ${i}` })),
    )
    expect(sections[0]?.rows).toHaveLength(60)
    expect(body).toContain('\u2026and 20 more')
  })

  it('an event of an earlier day that still goes on is one of today, in words and drawn', async () => {
    const { body, sections } = await sentWith([
      event({ title: 'Trip', startMs: W0 - 2 * DAY, endMs: W0 + 2 * DAY }),
      event({ id: 'f', title: 'Later', startMs: W0 + 3 * DAY, endMs: W0 + 3 * DAY + HOUR }),
    ])
    expect(sections.map((section) => section.rows.map((row) => row.title))).toEqual([
      ['Trip'],
      ['Later'],
    ])
    expect(sections[0]?.title).toMatch(/^Today/)
    expect(sections[0]?.rows[0]?.value).toBe('All day')
    expect(body.split('\n')[0]).toMatch(/^Today/)
    expect(body.split('\n')[1]).toContain('Trip')
  })

  it('the hours are the ones of its day: what is left of it, and the day a long one ends', async () => {
    const { sections } = await sentWith([
      event({ title: 'Ends', startMs: W0 - 2 * DAY, endMs: W0 + HOUR }),
      event({ id: 'f', title: 'Long', startMs: W0 + DAY, endMs: W0 + 3 * DAY }),
    ])
    expect(sections[0]?.rows[0]?.value).toMatch(/^\u2013\d\d:\d\d/)
    expect(sections[1]?.rows[0]?.value).toMatch(/^\d\d:\d\d.*\u2013Jun 4$/)
  })

  it('an event that is over is left out, whatever its source answers', async () => {
    const w = await digestWorld()
    const over = event({ title: 'Over', startMs: W0 - 2 * DAY, endMs: W0 - 2 * DAY + HOUR })
    const read = await readDigestCalendars(
      {
        installedSources: async () => ['src'],
        read: {
          timeoutMs: 1_000,
          logger: w.logger,
          sources: () => [
            {
              id: 'src',
              provider: {
                listCalendars: async () => [
                  { id: 'work', name: 'Work', source: 'addon', enabled: true, writes: [] },
                ],
                listEvents: async () => [],
                listEventsChecked: async () => ({ events: [over, event({})], unread: [] }),
              },
            },
          ],
        },
      },
      {},
      { startMs: W0, endMs: W0 + 7 * DAY },
    )
    expect(read.events.map((e) => e.title)).toEqual(['Shift'])
  })

  it('goes out with its words when the drawing is refused', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow())
    w.answer = (input) =>
      input.translations?.['en']?.blocks === undefined
        ? { recipient: 0, status: 'queued', deliveryId: 'd' }
        : { recipient: 0, status: 'refused', reason: 'content-refused' }
    await w.producer().tick()
    expect(w.raised).toHaveLength(2)
    expect(w.raised[1]?.body).toContain('Dentist')
    expect((await w.store.get('r1'))?.lastSentAt).toBe(w.now)
    expect(w.logger.lines.some((line) => line.includes('without its drawing'))).toBe(true)
  })
})
