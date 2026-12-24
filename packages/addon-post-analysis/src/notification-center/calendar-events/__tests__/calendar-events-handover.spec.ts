/**
 * The hand-over of the calendar digests (planning#1452), with the two real sides: this one's store,
 * outbox and producer, and the calendars' store, adoption and producer, on one clock. What must
 * hold is one delivery per rule, window and target: none twice, none lost.
 */
import {
  CALENDAR_DIGEST_ADOPTION_CALLER,
  type CalendarDigestAdoptOutput,
  type RecordKindHandle,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  DAY,
  digestWorld,
  MIN,
  person,
  sentTo,
  W0,
  type DigestWorld,
} from '../../../../../system/src/builtins/calendars/__tests__/support/digest-world.js'
import { createDigestAdoption } from '../../../../../system/src/builtins/calendars/digest/digest-adoption.js'
import { makeSilentLogger } from '../../../pipeline-analytics/__tests__/test-helpers.js'
import { makeNcRecords } from '../../__tests__/support/nc-test-deps.js'
import { NcOutbox } from '../../outbox.js'
import { type CalendarEventsRuleBody, ncRecordKinds } from '../../record-kinds.js'
import { NcTextCatalog } from '../../text-catalog.js'
import {
  CalendarEventsHandover,
  HANDOVER_REFUSED_RETRY_MS,
  type CalendarDigestAdoptPort,
  whyNotMovable,
} from '../calendar-events-handover.js'
import { NcCalendarEventsProducer } from '../calendar-events-producer.js'
import type { NcCalendarEventsRule } from '../calendar-events-rule.js'
import { NcCalendarEventsStore } from '../calendar-events-store.js'

const DIGEST: NcCalendarEventsRule = {
  id: 'r1',
  name: 'Morning',
  enabled: true,
  schedule: {
    windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 419, endMinute: 420 }],
    timezone: 'UTC',
  },
  horizonDays: 7,
  deliverEmpty: false,
  targets: [{ targetId: 'phone' }, { targetId: 'chat' }],
  priority: 4,
  createdBy: 'ann',
  createdAt: 10,
  updatedAt: 20,
}

interface Side {
  readonly store: NcCalendarEventsStore
  readonly handover: CalendarEventsHandover
  readonly tick: () => Promise<unknown>
}

interface Both {
  readonly w: DigestWorld
  readonly outbox: NcOutbox
  /** The stored rows of this side. */
  readonly kind: RecordKindHandle<CalendarEventsRuleBody>
  /** This side as it is after a (re)start: its rows are read, its memory is empty. */
  readonly boot: () => Promise<Side>
  /** Every digest that went out, as `window:target`, from either side. */
  readonly delivered: () => Promise<readonly string[]>
  /** What the port does instead of the real calendars. */
  adopt: CalendarDigestAdoptPort['adopt']
  readonly realAdopt: CalendarDigestAdoptPort['adopt']
  present: boolean
  ownWording: boolean
  failOutbox: boolean
}

async function both(rules: readonly Partial<NcCalendarEventsRule>[] = [{}]): Promise<Both> {
  const w = await digestWorld()
  // An event every day, so every window has something to say.
  w.events = [0, 1, 2, 3, 4].map((day) => ({
    id: `e${String(day)}`,
    calendarId: 'work',
    title: `Day ${String(day)}`,
    startMs: W0 + day * DAY + 3 * 60 * MIN,
    endMs: W0 + day * DAY + 4 * 60 * MIN,
  }))
  const { records } = makeNcRecords()
  const kind = records.kind(ncRecordKinds['calendar-events-rules'])
  for (const patch of rules) {
    const { id, ...data } = { ...DIGEST, ...patch }
    await kind.put({ id, data })
  }
  const outbox = new NcOutbox({
    records,
    logger: makeSilentLogger(),
    deliver: async () => ({ ok: true }),
    now: () => w.now,
  })
  const adoption = createDigestAdoption({
    store: w.store,
    users: async () => {
      if (w.failUsers) throw new Error('users are down')
      return w.users
    },
    targets: async () => ({ targets: [...w.targets], unreadable: [] }),
    logger: w.logger,
    now: () => w.now,
  })
  const realAdopt: CalendarDigestAdoptPort['adopt'] = (rule) =>
    adoption.adopt(Object.assign({ ...rule }, { callerAddonId: CALENDAR_DIGEST_ADOPTION_CALLER }))
  const b: Both = {
    w,
    outbox,
    kind,
    realAdopt,
    adopt: realAdopt,
    present: true,
    ownWording: false,
    failOutbox: false,
    boot: async () => {
      const store = new NcCalendarEventsStore({
        kind,
        logger: makeSilentLogger(),
        now: () => w.now,
      })
      await store.load()
      const handover = new CalendarEventsHandover({
        store,
        outbox: {
          readRowState: async (id) => {
            if (b.failOutbox) throw new Error('outbox is down')
            return outbox.readRowState(id)
          },
        },
        port: { available: async () => b.present, adopt: (rule) => b.adopt(rule) },
        ownWording: () => b.ownWording,
        logger: makeSilentLogger(),
        now: () => w.now,
      })
      const producer = new NcCalendarEventsProducer({
        store,
        outbox,
        calendars: {
          listCalendars: async () => [{ id: 'src:work' }],
          listEvents: async ({ startMs, endMs }) =>
            w.events.filter((e) => e.endMs > startMs && e.startMs < endMs),
        },
        people: async () => {
          if (w.failUsers) throw new Error('users are down')
          return w.users
        },
        texts: new NcTextCatalog(),
        logger: makeSilentLogger(),
        now: () => w.now,
        handover,
      })
      return { store, handover, tick: () => producer.tick() }
    },
    delivered: async () => {
      const old: string[] = []
      for (const patch of rules) {
        const id = patch.id ?? DIGEST.id
        for (let day = 0; day < 5; day += 1) {
          const end = W0 + day * DAY
          for (const target of ['phone', 'chat']) {
            const row = await outbox.readRowState(
              `${id}:calendar-events:${id}:${String(end)}:${target}`,
            )
            if (row.state !== 'missing') old.push(`${id}@${String(day)}:${target}`)
          }
        }
      }
      const fresh = w.raised.map((input, n) => {
        const [, , id, end] = input.occurrenceKey.split(':')
        return `${String(id)}@${String((Number(end) - W0) / DAY)}:${String(sentTo(w)[n])}`
      })
      return [...old, ...fresh].toSorted()
    },
  }
  return b
}

const DAY0 = ['r1@0:chat', 'r1@0:phone']

describe('a rule that moves', () => {
  it('is the same rule there, and is gone from here', async () => {
    const b = await both([{ generatedAt: W0 }])
    const old = await b.boot()
    await old.tick()
    expect(old.store.list()).toEqual([])
    expect(old.store.get('r1')).toBeNull()
    expect(await b.w.store.get('r1')).toMatchObject({
      name: 'Morning',
      ownerUserId: 'ann',
      enabled: true,
      generatedAt: W0,
      createdAt: 10,
      config: {
        schedule: DIGEST.schedule,
        targetIds: ['phone', 'chat'],
        priority: 4,
        horizonDays: 7,
        deliverEmpty: false,
      },
    })
    expect((await b.boot()).store.list()).toEqual([])
  })

  it('a disabled rule moves disabled', async () => {
    const b = await both([{ enabled: false }])
    const old = await b.boot()
    await old.tick()
    expect(old.store.list()).toEqual([])
    expect((await b.w.store.get('r1'))?.enabled).toBe(false)
  })

  it('belongs to the person it was for, not to who made it', async () => {
    const b = await both([{ ownerUserId: 'bob', targets: [{ targetId: 'bobs' }] }])
    await (await b.boot()).tick()
    expect((await b.w.store.get('r1'))?.ownerUserId).toBe('bob')
  })

  it('the row left here is switched off, for an older version of this addon', async () => {
    const b = await both()
    await (await b.boot()).tick()
    expect((await b.kind.get('r1'))?.data).toMatchObject({
      enabled: false,
      handover: { state: 'moved' },
    })
  })
})

describe('no window twice, none lost', () => {
  it('(a) a window this side is done with is not sent there', async () => {
    const b = await both([{ generatedAt: W0 }])
    await (await b.boot()).tick()
    await b.w.producer().tick()
    expect(await b.delivered()).toEqual([])
  })

  it('(b) queued here, then a crash before it was noted: not sent there', async () => {
    const b = await both()
    b.present = false
    await (await b.boot()).tick()
    expect(await b.delivered()).toEqual(DAY0)
    // The crash: the rows are in the outbox, the rule does not say so.
    const old = await b.boot()
    const rule = old.store.get('r1')
    if (rule === null) throw new Error('no rule')
    const { generatedAt: _lost, ...unnoted } = rule
    b.present = true
    expect(await old.handover.run(unnoted, { startMs: W0 - MIN, endMs: W0 })).toBe('theirs')
    expect((await b.w.store.get('r1'))?.generatedAt).toBe(W0)
    await b.w.producer().tick()
    expect(await b.delivered()).toEqual(DAY0)
  })

  it('(b2) queued here for one target only: the other one is sent there', async () => {
    const b = await both([{ targets: [{ targetId: 'phone' }] }])
    b.present = false
    await (await b.boot()).tick()
    const old = await b.boot()
    b.present = true
    await old.handover.run({ ...DIGEST }, { startMs: W0 - MIN, endMs: W0 })
    // The stored rule names one target; what is handed over is what was read.
    await b.w.store.update('r1', (r) => ({
      ...r,
      config: { ...r.config, targetIds: ['phone', 'chat'] },
    }))
    await b.w.producer().tick()
    expect(await b.delivered()).toEqual(DAY0)
  })

  it('(c) refused: this side keeps the window and sends it, and asks again an hour later', async () => {
    const b = await both()
    b.w.failUsers = true
    const old = await b.boot()
    await old.tick()
    await b.w.producer().tick()
    // Nobody can say now whether the owner may still have it: it is owed, not sent and not lost.
    expect(await b.delivered()).toEqual([])
    expect(old.store.list()[0]?.generatedAt).toBeUndefined()
    expect(old.handover.reasonFor(old.store.list()[0] ?? DIGEST)).toContain('cannot be read now')
    b.w.failUsers = false
    await old.tick()
    expect(await b.delivered()).toEqual(DAY0)
    b.w.now += HANDOVER_REFUSED_RETRY_MS - MIN
    await old.tick()
    expect(old.store.list()).toHaveLength(1)
    b.w.now += 2 * MIN
    await old.tick()
    expect(old.store.list()).toEqual([])
    await b.w.producer().tick()
    expect(await b.delivered()).toEqual(DAY0)
  })

  it('(c2) no answer, whether it was stored or not: nobody here sends, and it is asked again', async () => {
    for (const stored of [true, false]) {
      const b = await both()
      b.adopt = async (rule) => {
        if (stored) await b.realAdopt(rule)
        throw new Error('timed out')
      }
      const old = await b.boot()
      await old.tick()
      await old.tick()
      expect(old.store.list()[0]?.handover?.state).toBe('frozen')
      b.adopt = b.realAdopt
      await old.tick()
      expect(old.store.list()).toEqual([])
      await b.w.producer().tick()
      expect(await b.delivered()).toEqual(DAY0)
    }
  })

  it('(d) a crash between the freeze and the answer: one delivery', async () => {
    const b = await both()
    let hung = false
    b.adopt = () => {
      hung = true
      return new Promise<CalendarDigestAdoptOutput>(() => {})
    }
    void (await b.boot()).tick()
    while (!hung) await new Promise((resolve) => setTimeout(resolve, 1))
    b.adopt = b.realAdopt
    const old = await b.boot()
    expect(old.store.list()[0]?.handover?.state).toBe('frozen')
    await old.tick()
    await b.w.producer().tick()
    await old.tick()
    expect(await b.delivered()).toEqual(DAY0)
  })

  it('(d2) the freeze was stored but reported as failed: nothing is sent here', async () => {
    const b = await both()
    const old = await b.boot()
    const put = b.kind.put.bind(b.kind)
    vi.spyOn(b.kind, 'put').mockImplementationOnce(async (record) => {
      await put(record)
      throw new Error('timed out')
    })
    await old.tick()
    expect(await b.delivered()).toEqual([])
    const again = await b.boot()
    await again.tick()
    await b.w.producer().tick()
    expect(await b.delivered()).toEqual(DAY0)
  })

  it('(d3) frozen, and the calendars are gone: it waits for them', async () => {
    const b = await both()
    b.adopt = async () => {
      throw new Error('timed out')
    }
    const old = await b.boot()
    await old.tick()
    b.present = false
    const [frozen] = old.store.list()
    if (frozen === undefined) throw new Error('no rule')
    expect(await old.handover.run(frozen, null)).toBe('theirs')
    expect(old.store.list()[0]?.handover?.state).toBe('frozen')
  })

  it('(e) both sides ticking over three windows, moved on the second day', async () => {
    const b = await both([{}, { id: 'r2' }, { id: 'kept', tags: ['Family'] }])
    b.present = false
    const old = await b.boot()
    const fresh = b.w.producer()
    const pass = async () => {
      await Promise.all([old.tick(), fresh.tick()])
      await Promise.all([fresh.tick(), old.tick()])
    }
    await pass()
    b.w.now = W0 + DAY + MIN
    b.present = true
    await pass()
    b.w.now = W0 + 2 * DAY + MIN
    await pass()
    const all = ['kept', 'r1', 'r2'].flatMap((id) =>
      [0, 1, 2].flatMap((day) => [`${id}@${String(day)}:chat`, `${id}@${String(day)}:phone`]),
    )
    expect(await b.delivered()).toEqual(all)
    expect(old.store.list().map((rule) => rule.id)).toEqual(['kept'])
  })

  it('the calendars are not there yet, or the outbox cannot be read: this side goes on', async () => {
    for (const what of ['present', 'failOutbox'] as const) {
      const b = await both()
      b[what] = what === 'failOutbox'
      const old = await b.boot()
      await old.tick()
      expect(await b.delivered()).toEqual(DAY0)
      expect(old.store.list()[0]?.handover).toBeUndefined()
    }
  })
})

describe('a rule touched while it moves', () => {
  it('cannot be deleted or tagged between the freeze and the answer', async () => {
    const b = await both()
    b.adopt = async () => {
      throw new Error('timed out')
    }
    const old = await b.boot()
    await old.tick()
    await expect(old.store.delete('r1')).rejects.toThrow('being moved')
    await expect(old.store.setTags('r1', ['x'])).rejects.toThrow('being moved')
    expect(old.store.list()).toHaveLength(1)
  })

  it('a reload that started before the freeze does not bring the rule back', async () => {
    const b = await both()
    const old = await b.boot()
    const query = b.kind.query.bind(b.kind)
    vi.spyOn(b.kind, 'query').mockImplementationOnce(async (input) => {
      const read = await query(input)
      await new Promise((resolve) => setTimeout(resolve, 30))
      return read
    })
    await Promise.all([old.store.load(), old.tick()])
    expect(old.store.list()).toEqual([])
    b.w.now += DAY
    await old.tick()
    expect(await b.delivered()).toEqual([])
  })
})

it('a sent window is never noted as an earlier one', async () => {
  const { store } = await (await both()).boot()
  await store.markGenerated('r1', W0 + DAY)
  expect((await store.markGenerated('r1', W0)).generatedAt).toBe(W0 + DAY)
})

describe('a rule that cannot move stays, is sent from here, and says why', () => {
  it.each<[string, Partial<NcCalendarEventsRule>, string]>([
    ['its own text', { template: { title: 'Hi' } }, 'its own text'],
    ['tags', { tags: ['Family'] }, 'tags'],
    [
      'a target parameter',
      { targets: [{ targetId: 'phone', params: { a: 1 } }] },
      'single targets',
    ],
    ['a target override', { targetOverrides: { phone: { priority: 5 } } }, 'single targets'],
    [
      'too many targets',
      { targets: Array.from({ length: 21 }, (_, n) => ({ targetId: `t${String(n)}` })) },
      'more than 20 targets',
    ],
    ['an owner who is gone', { createdBy: 'gone' }, 'owner does not exist'],
    ["another person's target", { targets: [{ targetId: 'bobs' }] }, 'another person'],
  ])('%s', async (_what, patch, reason) => {
    const b = await both([patch])
    const old = await b.boot()
    await old.tick()
    const [kept] = old.store.list()
    if (kept === undefined) throw new Error('the rule is gone')
    expect(kept.handover).toBeUndefined()
    expect(kept.generatedAt).toBe(W0)
    expect(old.handover.reasonFor(kept)).toContain(reason)
    expect(await b.w.store.row(kept.id)).toBeNull()
  })

  it.each<[string, Partial<NcCalendarEventsRule>, DigestWorld['users'], number]>([
    ['deleted', { createdBy: 'gone' }, [], 0],
    ['disabled', {}, [person('ann', 'disabled')], 0],
    ['without the Calendar app', {}, [person('ann', 'not-allowed')], 0],
    ['whose access cannot be read', {}, [person('ann', 'unknown')], 0],
    ['an administrator', {}, [{ ...person('ann'), isAdmin: true }], 2],
    ['not the maker', { ownerUserId: 'bob' }, [person('ann'), person('bob', 'disabled')], 0],
  ])('is sent only for an owner who may see the calendars: %s', async (_who, patch, users, sent) => {
    const b = await both([{ tags: ['Family'], ...patch }])
    b.w.users = users
    const old = await b.boot()
    await old.tick()
    expect(await b.delivered()).toHaveLength(sent)
    const [kept] = old.store.list()
    expect(kept?.enabled).toBe(true)
    // Closed unsent when it is known, owed when it is not.
    const owed = users.some((user) => user.access === 'unknown')
    expect(kept?.generatedAt).toBe(owed ? undefined : W0)
    b.w.users = [person('ann'), person('bob'), person('gone')]
    await old.tick()
    expect(await b.delivered()).toHaveLength(owed ? 2 : sent)
  })

  it('a schedule by season, or an id that is too long', () => {
    const schedule = { ...DIGEST.schedule, modes: { holiday: false } }
    expect(whyNotMovable({ ...DIGEST, schedule }, false)).toContain('season or on holidays')
    expect(whyNotMovable({ ...DIGEST, id: 'r'.repeat(151) }, false)).toContain('id is too long')
    expect(whyNotMovable(DIGEST, false)).toBeNull()
  })

  it("the hub's own wording", async () => {
    const b = await both()
    b.ownWording = true
    const old = await b.boot()
    await old.tick()
    expect(await b.delivered()).toEqual(DAY0)
    expect(old.handover.reasonFor(DIGEST)).toContain('own wording')
  })
})
