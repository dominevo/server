/**
 * The calendar-events producer must hand the outbox a BATCH. Passing one row
 * at a time threw `inputs is not iterable` on every tick (2026-10-05).
 */
import { describe, expect, it, vi } from 'vitest'
import type { NcOutbox } from '../../outbox.js'
import { failedResult, queuedResult } from '../../__tests__/enqueue-fixtures.js'
import { NcTextCatalog } from '../../text-catalog.js'
import { NcCalendarEventsProducer } from '../calendar-events-producer.js'
import type { NcCalendarEventsRule } from '../calendar-events-rule.js'
import type { NcCalendarEventsStore } from '../calendar-events-store.js'

/** The batch `NcOutbox.enqueue` takes — what the producer hands it. */
type EnqueueBatch = Parameters<NcOutbox['enqueue']>[0]

const WINDOW_END = Date.UTC(2026, 9, 5, 16, 5) // 18:05 Europe/Berlin (CEST)
const NOW = WINDOW_END + 60_000
const ALLOWED = async () => [{ id: 'u', isAdmin: false, access: 'allowed' as const }]

function rule(over: Partial<NcCalendarEventsRule> = {}): NcCalendarEventsRule {
  return {
    id: 'cal-rule-1',
    name: 'Test calendars',
    enabled: true,
    schedule: {
      windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 1080, endMinute: 1085 }],
      timezone: 'Europe/Berlin',
    },
    calendars: ['cal-a'],
    horizonDays: 7,
    deliverEmpty: false,
    targets: [{ targetId: 'zentik-1' }],
    priority: 3,
    createdBy: 'u',
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 86_400_000,
    ...over,
  }
}

describe('NcCalendarEventsProducer', () => {
  it('enqueues the built rows as one batch — never one object at a time', async () => {
    const enqueue = vi.fn(async (_batch: EnqueueBatch) => queuedResult(1))
    const markGenerated = vi.fn(async () => rule({ generatedAt: WINDOW_END }))
    const store = {
      listEnabled: () => [rule()],
      markGenerated,
    } as unknown as NcCalendarEventsStore
    const outbox = { enqueue } as unknown as NcOutbox
    const producer = new NcCalendarEventsProducer({
      store,
      outbox,
      calendars: {
        listCalendars: async () => [{ id: 'cal-a' }],
        listEvents: async () => [
          {
            id: 'e1',
            calendarId: 'cal-a',
            title: 'Rifiuti',
            startMs: NOW + 3_600_000,
            endMs: NOW + 7_200_000,
            allDay: false,
          },
        ],
      },
      people: ALLOWED,
      texts: new NcTextCatalog({ language: 'it' }),
      logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() } as never,
      now: () => NOW,
    })

    const report = await producer.tick()
    expect(report).toEqual({ examined: 1, sent: 1, empty: 0, skipped: 0, failed: 0 })
    expect(enqueue).toHaveBeenCalledTimes(1)
    const [batch] = enqueue.mock.calls[0] ?? []
    expect(Array.isArray(batch)).toBe(true)
    expect(batch).toHaveLength(1)
    expect(batch?.[0]).toMatchObject({
      ruleId: 'cal-rule-1',
      targetId: 'zentik-1',
      recordKind: 'calendar-events',
    })
    expect(markGenerated).toHaveBeenCalledWith('cal-rule-1', WINDOW_END)
  })

  it("hands the rule's per-target settings to the row builder (D1032)", async () => {
    const enqueue = vi.fn(async (_batch: EnqueueBatch) => queuedResult(2))
    const store = {
      listEnabled: () => [
        rule({
          targets: [{ targetId: 'phone' }, { targetId: 'echo' }],
          targetOverrides: { echo: { priority: 5, attachment: 'none' } },
        }),
      ],
      markGenerated: vi.fn(async () => rule({ generatedAt: WINDOW_END })),
    } as unknown as NcCalendarEventsStore
    const producer = new NcCalendarEventsProducer({
      store,
      outbox: { enqueue } as unknown as NcOutbox,
      calendars: {
        listCalendars: async () => [{ id: 'cal-a' }],
        listEvents: async () => [
          {
            id: 'e1',
            calendarId: 'cal-a',
            title: 'Rifiuti',
            startMs: NOW + 3_600_000,
            endMs: NOW + 7_200_000,
            allDay: false,
          },
        ],
      },
      people: ALLOWED,
      texts: new NcTextCatalog({ language: 'it' }),
      logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() } as never,
      now: () => NOW,
    })
    await producer.tick()
    const [batch] = enqueue.mock.calls[0] ?? []
    const byTarget = new Map((batch ?? []).map((row) => [row.targetId, row.payload]))
    expect(byTarget.get('echo')?.priority).toBe(5)
    expect(byTarget.get('echo')?.targetSettings).toEqual({ attachment: 'none' })
    expect(byTarget.get('phone')?.priority).toBe(3)
  })

  it('leaves a listed but unreadable calendar out of the digest and names it, instead of reading "no events" (planning#1474)', async () => {
    const enqueue = vi.fn(async (_batch: EnqueueBatch) => queuedResult(1))
    const warn = vi.fn()
    const asked: (readonly string[])[] = []
    const producer = new NcCalendarEventsProducer({
      store: {
        listEnabled: () => [rule({ calendars: ['cal-a', 'cal-down'] })],
        markGenerated: vi.fn(async () => rule({ generatedAt: WINDOW_END })),
      } as unknown as NcCalendarEventsStore,
      outbox: { enqueue } as unknown as NcOutbox,
      calendars: {
        listCalendars: async () => [
          { id: 'cal-a' },
          { id: 'cal-down', readBlocked: { reason: 'sign-in-required' } },
        ],
        listEvents: async ({ calendarIds }) => {
          asked.push(calendarIds)
          return [
            {
              id: 'e1',
              calendarId: 'cal-a',
              title: 'Rifiuti',
              startMs: NOW + 3_600_000,
              endMs: NOW + 7_200_000,
              allDay: false,
            },
          ]
        },
      },
      people: ALLOWED,
      texts: new NcTextCatalog({ language: 'it' }),
      logger: { info: vi.fn(), warn, debug: vi.fn(), error: vi.fn() } as never,
      now: () => NOW,
    })
    await producer.tick()
    expect(asked).toEqual([['cal-a']])
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('cannot be read'),
      expect.objectContaining({ meta: expect.objectContaining({ calendarIds: ['cal-down'] }) }),
    )
  })

  describe('a window with an unreadable calendar is not consumed for good', () => {
    function producerOf(
      calendars: readonly { id: string; readBlocked?: { reason: string } }[],
      over: Partial<NcCalendarEventsRule> = {},
    ) {
      const enqueue = vi.fn(async (_batch: EnqueueBatch) => queuedResult(1))
      const markGenerated = vi.fn(async () => rule({ generatedAt: WINDOW_END }))
      const warn = vi.fn()
      const listEvents = vi.fn(async () => [
        {
          id: 'e1',
          calendarId: 'cal-a',
          title: 'Rifiuti',
          startMs: NOW + 3_600_000,
          endMs: NOW + 7_200_000,
          allDay: false,
        },
      ])
      const producer = new NcCalendarEventsProducer({
        store: {
          listEnabled: () => [rule({ calendars: ['cal-a', 'cal-down'], ...over })],
          markGenerated,
        } as unknown as NcCalendarEventsStore,
        outbox: { enqueue } as unknown as NcOutbox,
        calendars: { listCalendars: async () => calendars, listEvents },
        people: ALLOWED,
        texts: new NcTextCatalog({ language: 'it' }),
        logger: { info: vi.fn(), warn, debug: vi.fn(), error: vi.fn() } as never,
        now: () => NOW,
      })
      return { producer, enqueue, markGenerated, warn, listEvents }
    }
    const DOWN = { reason: 'unreachable' }

    it('every calendar in scope blocked: nothing marked generated, no digest, retried, logged once per window', async () => {
      for (const deliverEmpty of [false, true]) {
        const t = producerOf(
          [
            { id: 'cal-a', readBlocked: DOWN },
            { id: 'cal-down', readBlocked: DOWN },
          ],
          { deliverEmpty },
        )
        const first = await t.producer.tick()
        const second = await t.producer.tick()
        expect(first).toMatchObject({ sent: 0, empty: 0, skipped: 1 })
        expect(second).toMatchObject({ sent: 0, empty: 0, skipped: 1 })
        expect(t.markGenerated).not.toHaveBeenCalled()
        expect(t.enqueue).not.toHaveBeenCalled()
        expect(t.listEvents).not.toHaveBeenCalled()
        expect(t.warn).toHaveBeenCalledTimes(1)
      }
    })

    it('recovers: a later tick with the calendars readable delivers the same window', async () => {
      let down = true
      let generatedAt: number | undefined
      const t = producerOf([])
      const calendars = [{ id: 'cal-a' }, { id: 'cal-down' }]
      const blocked = calendars.map((c) => ({ ...c, readBlocked: DOWN }))
      const producer = new NcCalendarEventsProducer({
        store: {
          listEnabled: () => [rule({ calendars: ['cal-a', 'cal-down'], generatedAt })],
          markGenerated: async (_id: string, endMs: number) => {
            generatedAt = endMs
            return rule({ generatedAt })
          },
        } as unknown as NcCalendarEventsStore,
        outbox: { enqueue: t.enqueue } as unknown as NcOutbox,
        calendars: {
          listCalendars: async () => (down ? blocked : calendars),
          listEvents: t.listEvents,
        },
        people: ALLOWED,
        texts: new NcTextCatalog({ language: 'it' }),
        logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() } as never,
        now: () => NOW,
      })
      await producer.tick()
      expect(t.enqueue).not.toHaveBeenCalled()
      down = false
      expect(await producer.tick()).toMatchObject({ sent: 1 })
      expect(t.enqueue).toHaveBeenCalledTimes(1)
    })

    it('only some blocked: the readable ones are delivered and the window is marked generated', async () => {
      const t = producerOf([{ id: 'cal-a' }, { id: 'cal-down', readBlocked: DOWN }])
      expect(await t.producer.tick()).toMatchObject({ sent: 1, skipped: 0 })
      expect(t.enqueue).toHaveBeenCalledTimes(1)
      expect(t.markGenerated).toHaveBeenCalledWith('cal-rule-1', WINDOW_END)
    })
  })

  describe('a refused enqueue is retried, never stamped as delivered (planning#1505)', () => {
    function producerOf(answers: () => ReturnType<typeof queuedResult>) {
      const enqueue = vi.fn(async (_batch: EnqueueBatch) => answers())
      const markGenerated = vi.fn(async () => rule({ generatedAt: WINDOW_END }))
      const error = vi.fn()
      const producer = new NcCalendarEventsProducer({
        store: {
          listEnabled: () => [rule()],
          markGenerated,
        } as unknown as NcCalendarEventsStore,
        outbox: { enqueue } as unknown as NcOutbox,
        calendars: {
          listCalendars: async () => [{ id: 'cal-a' }],
          listEvents: async () => [
            {
              id: 'e1',
              calendarId: 'cal-a',
              title: 'Rifiuti',
              startMs: NOW + 3_600_000,
              endMs: NOW + 7_200_000,
              allDay: false,
            },
          ],
        },
        people: ALLOWED,
        texts: new NcTextCatalog({ language: 'it' }),
        logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error } as never,
        now: () => NOW,
      })
      return { producer, enqueue, markGenerated, error }
    }

    it('marks nothing while the store refuses, and marks once when the next tick lands', async () => {
      let refuse = true
      const t = producerOf(() => (refuse ? failedResult() : queuedResult(1)))
      expect(await t.producer.tick()).toMatchObject({ sent: 0, failed: 1 })
      expect(t.markGenerated).not.toHaveBeenCalled()
      refuse = false
      expect(await t.producer.tick()).toMatchObject({ sent: 1, failed: 0 })
      expect(t.enqueue).toHaveBeenCalledTimes(2)
      expect(t.markGenerated).toHaveBeenCalledTimes(1)
      expect(t.markGenerated).toHaveBeenCalledWith('cal-rule-1', WINDOW_END)
      expect(t.error).not.toHaveBeenCalled()
    })

    it('gives up after ten ticks: marks the window and logs an error', async () => {
      const t = producerOf(() => failedResult())
      for (let i = 0; i < 9; i += 1) await t.producer.tick()
      expect(t.markGenerated).not.toHaveBeenCalled()
      await t.producer.tick()
      expect(t.enqueue).toHaveBeenCalledTimes(10)
      expect(t.markGenerated).toHaveBeenCalledTimes(1)
      expect(t.error).toHaveBeenCalledTimes(1)
    })
  })
})
