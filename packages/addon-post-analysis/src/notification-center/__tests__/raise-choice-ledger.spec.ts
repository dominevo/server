/**
 * planning#1504, the final review of the choices: a tapped choice in the answers ledger is
 * ordered, dropped, waited for and given up like an answered step.
 *
 * Disarm, one per gate:
 *  - leave the choice out of `oldestWaiting`, or drop the sort of `due` -> "oldest waiting item" fails;
 *  - carry the choice over when the key is raised again -> "starts with no choice" fails;
 *  - drop `choiceNeverHandedOver` from the take-over line -> "says the choice" fails;
 *  - log the take-over before the write -> "says nothing" fails;
 *  - drop the choice's own `nextAttemptAt` check -> "waits its own turn" fails (two calls);
 *  - keep the 24 h bound to steps -> "given up" fails (still pending);
 *  - store an outcome over a choice that is no longer pending -> "already settled" fails.
 */
import type {
  InMemoryRecords,
  NotificationAnswerDeliverInput,
  NotificationAnswerDeliverOutput,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { ANSWER_HANDOVER_WINDOW_MS, NcAnswerHandover } from '../content-answer-handover.js'
import {
  ANSWERS_NEW_RAISE_AFTER_MS,
  type AnswerLedgerChoice,
  type AnswerLedgerHeld,
  type AnswerLedgerOwner,
  type AnswerLedgerStep,
} from '../content-answers.js'
import { NcContentAnswersStore } from '../content-answers-store.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const AT = 1_798_100_000_000
const RAISED_AT = 1_000
const owner = (occurrenceKey: string, raisedAt = RAISED_AT): AnswerLedgerOwner => ({
  addonId: 'words',
  occurrenceKey,
  userId: 'ann',
  raisedAt,
})
const choiceAt = (at: number, change: Partial<AnswerLedgerChoice> = {}): AnswerLedgerChoice => ({
  choice: 'h1',
  at,
  handed: 'pending',
  attempts: 0,
  nextAttemptAt: at,
  ...change,
})
const stepAt = (savedAt: number, change: Partial<AnswerLedgerStep> = {}): AnswerLedgerStep => ({
  step: 'w:haus',
  choice: 'a',
  at: savedAt,
  savedAt,
  handed: 'pending',
  attempts: 0,
  nextAttemptAt: savedAt,
  ...change,
})

interface Rig {
  readonly records: InMemoryRecords
  readonly logs: LogLine[]
  readonly ledger: NcContentAnswersStore
  keep(of: AnswerLedgerOwner, held: AnswerLedgerHeld): Promise<void>
}

function rigged(): Rig {
  const records = makeNcRecords()
  const logs: LogLine[] = []
  const ledger = new NcContentAnswersStore({
    records: records.records,
    logger: makeRecordingLogger(logs),
  })
  return {
    records,
    logs,
    ledger,
    keep: (of, held) => ledger.changeRow(of, () => ({ ...held, value: undefined })),
  }
}

type Deliver = (input: NotificationAnswerDeliverInput) => Promise<NotificationAnswerDeliverOutput>

function handoverOf(rig: Rig, clock: { now: number }, deliver: Deliver): NcAnswerHandover {
  return new NcAnswerHandover({
    store: rig.ledger,
    deliver: (_addonId, input) => deliver(input),
    logger: makeRecordingLogger(rig.logs),
    now: () => clock.now,
  })
}

const takeOvers = (rig: Rig) => rig.logs.filter((line) => line.message.includes('raised again'))

describe('the order of the hand-over', () => {
  it('a row counts by its oldest waiting item, a step or the choice', async () => {
    // The older an item, the later it is due (it was tried more often): the order the store reads
    // by is the reverse of the one asked for.
    const due = (after: number) => ({ nextAttemptAt: AT + 500 - after })
    const step = (after: number) => stepAt(AT + after, due(after))
    const choice = (after: number) => choiceAt(AT + after, due(after))
    const handed = { handed: 'accepted' } as const
    const rows: ReadonlyArray<readonly [string, AnswerLedgerHeld]> = [
      ['step-10', { steps: [step(10)] }],
      ['choice-20', { steps: [], choice: choice(20) }],
      ['step-30', { steps: [step(30)] }],
      ['choice-40-step-90', { steps: [step(90)], choice: choice(40) }],
      ['handed-choice-1-step-50', { steps: [step(50)], choice: { ...choice(1), ...handed } }],
      ['handed-step-2-choice-60', { steps: [{ ...step(2), ...handed }], choice: choice(60) }],
    ]
    // Written in both orders: no order of the store itself gives this one twice.
    for (const written of [rows, [...rows].reverse()]) {
      const rig = rigged()
      for (const [key, held] of written) await rig.keep(owner(key), held)
      const read = await rig.ledger.due(AT + 1_000)
      expect(read.map((row) => row.occurrenceKey)).toEqual(rows.map(([key]) => key))
    }
  })
})

describe('a key raised again', () => {
  const again = owner('practice:1', RAISED_AT + ANSWERS_NEW_RAISE_AFTER_MS)

  it('starts with no choice: the one of the earlier raise is dropped', async () => {
    const rig = rigged()
    await rig.keep(owner('practice:1'), { steps: [], choice: choiceAt(AT) })
    const held = await rig.ledger.changeRow(again, (stands) => ({
      steps: [stepAt(AT)],
      ...(stands.choice !== undefined ? { choice: stands.choice } : {}),
      value: stands,
    }))
    expect(held).toEqual({ steps: [] })
    const stored = await rig.ledger.read(again)
    expect(stored?.steps).toHaveLength(1)
    expect(stored?.choice).toBeUndefined()
  })

  it('says the choice that was never handed over, and only that one', async () => {
    for (const [handed, never] of [
      ['pending', true],
      ['accepted', false],
    ] as const) {
      const rig = rigged()
      await rig.keep(owner('practice:1'), { steps: [], choice: choiceAt(AT, { handed }) })
      await rig.keep(again, { steps: [stepAt(AT)] })
      expect(takeOvers(rig)).toHaveLength(1)
      expect(takeOvers(rig)[0]?.extras).toMatchObject({
        meta: { neverHandedOver: [], choiceNeverHandedOver: never },
      })
    }
  })

  it('says nothing when nothing was written, or the write failed: the earlier answers still stand', async () => {
    const rig = rigged()
    await rig.keep(owner('practice:1'), { steps: [stepAt(AT)], choice: choiceAt(AT) })
    await rig.ledger.changeRow(again, (held) => ({ ...held, value: undefined }))
    expect(takeOvers(rig)).toEqual([])
    rig.records.failWrites(true)
    await expect(rig.keep(again, { steps: [stepAt(AT)] })).rejects.toThrow()
    rig.records.failWrites(false)
    expect(takeOvers(rig)).toEqual([])
    expect((await rig.ledger.read(owner('practice:1')))?.choice?.handed).toBe('pending')
    // Once the write lands, it is said.
    await rig.keep(again, { steps: [stepAt(AT)] })
    expect(takeOvers(rig)).toHaveLength(1)
  })
})

describe('the hand-over of a choice', () => {
  const key = owner('practice:1')

  it('waits its own turn when its row is due for a step', async () => {
    const rig = rigged()
    const clock = { now: AT }
    const deliver = vi.fn<Deliver>(async () => ({ status: 'accepted' }))
    const later = choiceAt(AT, { attempts: 1, nextAttemptAt: AT + 5_000 })
    await rig.keep(key, { steps: [stepAt(AT)], choice: later })
    const handover = handoverOf(rig, clock, deliver)
    await handover.run()
    expect(deliver.mock.calls.map(([input]) => input.kind)).toEqual(['step'])
    expect((await rig.ledger.read(key))?.choice).toEqual(later)
    clock.now += 5_000
    await handover.run()
    expect(deliver.mock.calls.map(([input]) => input.kind)).toEqual(['step', 'choice'])
  })

  it('is given up 24 h after the tap was saved, with one error that names it by kind', async () => {
    const rig = rigged()
    const clock = { now: AT }
    const deliver = vi.fn<Deliver>(async () => {
      throw new Error('no provider')
    })
    await rig.keep(key, { steps: [], choice: choiceAt(AT) })
    const handover = handoverOf(rig, clock, deliver)
    await handover.run()
    clock.now = AT + ANSWER_HANDOVER_WINDOW_MS - 1
    await handover.run()
    expect(deliver).toHaveBeenCalledTimes(2)
    expect((await rig.ledger.read(key))?.choice?.handed).toBe('pending')
    clock.now = AT + 2 * ANSWER_HANDOVER_WINDOW_MS
    await handover.run()
    await handover.run()
    expect(deliver).toHaveBeenCalledTimes(2)
    expect((await rig.ledger.read(key))?.choice?.handed).toBe('dead')
    const errors = rig.logs.filter((line) => line.level === 'error')
    expect(errors).toHaveLength(1)
    expect(errors[0]?.extras).toMatchObject({
      meta: { occurrenceKey: 'practice:1', kind: 'choice', reason: 'not-taken-in-time' },
    })
  })

  it('an outcome that comes back late leaves a choice already settled as it is', async () => {
    const rig = rigged()
    const clock = { now: AT }
    const settled = choiceAt(AT, { handed: 'accepted' })
    await rig.keep(key, { steps: [], choice: choiceAt(AT) })
    const handover = handoverOf(rig, clock, async () => {
      // Another hand-over settles the choice while this call is under way, and this one fails.
      await rig.keep(key, { steps: [], choice: settled })
      throw new Error('late')
    })
    await handover.run()
    expect((await rig.ledger.read(key))?.choice).toEqual(settled)
  })
})
