/**
 * planning#1504: a saved answer reaches the addon that raised its notification, once, and is
 * not lost to a restart or to an addon that is not answering yet.
 *
 * Disarm, one per gate:
 *  - mark a thrown call `accepted` -> "throws twice, then accepts" fails (one call);
 *  - keep the queue in memory -> "saved before a restart" fails (nothing handed);
 *  - retry an `ignored` -> "ignored is final" fails;
 *  - drop the 24 h bound -> "an addon that never answers" fails (still pending);
 *  - let two passes run at once -> "a pass asked for during a pass" fails (two calls).
 */
import type {
  NotificationAnswerDeliverInput,
  NotificationAnswerDeliverOutput,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makeRecordingLogger } from '../../pipeline-analytics/__tests__/boot-analytics.js'
import {
  ANSWER_HANDOVER_STEADY_MS,
  ANSWER_HANDOVER_WINDOW_MS,
  NcAnswerHandover,
} from '../content-answer-handover.js'
import { NcContentAnswersStore } from '../content-answers-store.js'
import {
  type AskWorld,
  answersPlane,
  answersPorts,
  callPlane,
  closeAskServers,
  makeAskWorld,
} from './support/ask-world.js'
import { ncTable } from './support/nc-test-deps.js'

afterEach(closeAskServers)

const AT = 1_798_100_000_000
type Deliver = (input: NotificationAnswerDeliverInput) => Promise<NotificationAnswerDeliverOutput>

interface Rig {
  readonly world: AskWorld
  readonly path: string
  readonly calls: NotificationAnswerDeliverInput[]
  readonly handover: NcAnswerHandover
  gone: boolean
  answer(step: string, choice: string): Promise<number>
  /** The hand-over state of each stored step. */
  handed(): readonly unknown[]
}

function handoverOver(world: AskWorld, deliver: Deliver, rig: { gone: boolean }): NcAnswerHandover {
  return new NcAnswerHandover({
    store: new NcContentAnswersStore({
      records: world.records.records,
      logger: makeRecordingLogger(world.logs),
    }),
    deliver: (_addonId, input) => deliver(input),
    sourceGone: async () => rig.gone,
    logger: makeRecordingLogger(world.logs),
    now: () => world.clock.now,
  })
}

async function rigged(respond: Deliver, kick = false): Promise<Rig> {
  const world = makeAskWorld()
  await world.raiseAndSend({ recipients: [{ kind: 'target', targetId: 'phone-ann' }] })
  world.clock.now = AT
  const calls: NotificationAnswerDeliverInput[] = []
  const state = { gone: false }
  const handover = handoverOver(
    world,
    (input) => {
      calls.push(input)
      return respond(input)
    },
    state,
  )
  const path = `/${(world.sends[0]?.notification.content ?? '').slice('content/'.length)}/answers`
  const plane = answersPlane(world, {
    ports: { ...answersPorts(world), ...(kick ? { saved: () => void handover.run() } : {}) },
  })
  return {
    world,
    path,
    calls,
    handover,
    get gone() {
      return state.gone
    },
    set gone(value: boolean) {
      state.gone = value
    },
    answer: async (step, choice) =>
      (
        await callPlane(plane, path, 'ann', {
          method: 'POST',
          body: JSON.stringify({ answers: [{ step, choice, at: AT }] }),
        })
      ).status,
    handed: () =>
      [...ncTable(world.records, 'content-answers').values()].flatMap((row) =>
        Array.isArray(row['steps']) ? row['steps'].map((step) => Object(step).handed) : [],
      ),
  }
}

const accepted: Deliver = async () => ({ status: 'accepted' })
const errorsOf = (world: AskWorld) => world.logs.filter((line) => line.level === 'error')

describe('the hand-over of an answer to its addon (planning#1504)', () => {
  it('hands the answer with what the addon needs, and only once', async () => {
    const rig = await rigged(accepted)
    expect(await rig.answer('w:haus', 'b')).toBe(200)
    await rig.handover.run()
    expect(rig.calls).toEqual([
      {
        answerId: expect.stringMatching(/^[0-9a-f]{40}$/),
        kind: 'step',
        occurrenceKey: 'practice:1',
        userId: 'ann',
        stepId: 'w:haus',
        choiceId: 'b',
        correct: true,
        answeredAt: AT,
        attempt: 1,
      },
    ])
    expect(rig.handed()).toEqual(['accepted'])
    rig.world.clock.now += ANSWER_HANDOVER_STEADY_MS
    await rig.handover.run()
    expect(rig.calls).toHaveLength(1)
  })

  it('an addon that throws twice, then accepts, is called three times with one answer id, after 5 s and 30 s, and marked once', async () => {
    let failures = 2
    const rig = await rigged(async () => {
      if (failures > 0) {
        failures -= 1
        throw new Error('no provider yet')
      }
      return { status: 'accepted' }
    })
    await rig.answer('w:haus', 'a')
    await rig.handover.run()
    expect(rig.calls).toHaveLength(1)
    rig.world.clock.now += 4_999
    await rig.handover.run()
    expect(rig.calls).toHaveLength(1)
    rig.world.clock.now += 1
    await rig.handover.run()
    expect(rig.calls).toHaveLength(2)
    expect(rig.handed()).toEqual(['pending'])
    rig.world.clock.now += 29_999
    await rig.handover.run()
    expect(rig.calls).toHaveLength(2)
    rig.world.clock.now += 1
    await rig.handover.run()
    expect(rig.calls.map((call) => call.attempt)).toEqual([1, 2, 3])
    expect(new Set(rig.calls.map((call) => call.answerId)).size).toBe(1)
    expect(rig.handed()).toEqual(['accepted'])
    rig.world.clock.now += ANSWER_HANDOVER_STEADY_MS
    await rig.handover.run()
    expect(rig.calls).toHaveLength(3)
    expect(errorsOf(rig.world)).toEqual([])
  })

  it('an answer saved before a restart is handed over by the hand-over that starts after it', async () => {
    const rig = await rigged(accepted)
    await rig.answer('w:haus', 'a')
    await rig.answer('p:warten-auf', 'a')
    expect(rig.calls).toEqual([])
    const after: NotificationAnswerDeliverInput[] = []
    const restarted = handoverOver(
      rig.world,
      async (input) => {
        after.push(input)
        return { status: 'accepted' }
      },
      rig,
    )
    await restarted.run()
    expect(after.map((call) => [call.stepId, call.choiceId, call.correct])).toEqual([
      ['w:haus', 'a', false],
      ['p:warten-auf', 'a', true],
    ])
    expect(rig.handed()).toEqual(['accepted', 'accepted'])
  })

  it('`ignored` is final: the addon is not asked again', async () => {
    const rig = await rigged(async () => ({ status: 'ignored', reason: 'already-reviewed' }))
    await rig.answer('w:haus', 'a')
    await rig.handover.run()
    rig.world.clock.now += ANSWER_HANDOVER_STEADY_MS
    await rig.handover.run()
    expect(rig.calls).toHaveLength(1)
    expect(rig.handed()).toEqual(['ignored'])
    expect(errorsOf(rig.world)).toEqual([])
  })

  it('an addon that never answers is tried until 24 h after the answer, then given up with one error that names addon, occurrence and step', async () => {
    const rig = await rigged(async () => {
      throw new Error('no provider')
    })
    await rig.answer('w:haus', 'a')
    while (rig.world.clock.now - AT < ANSWER_HANDOVER_WINDOW_MS - ANSWER_HANDOVER_STEADY_MS) {
      await rig.handover.run()
      rig.world.clock.now += ANSWER_HANDOVER_STEADY_MS
    }
    expect(rig.handed()).toEqual(['pending'])
    expect(errorsOf(rig.world)).toEqual([])
    const tried = rig.calls.length
    expect(tried).toBeGreaterThan(100)
    rig.world.clock.now = AT + ANSWER_HANDOVER_WINDOW_MS
    await rig.handover.run()
    await rig.handover.run()
    expect(rig.handed()).toEqual(['dead'])
    expect(rig.calls).toHaveLength(tried)
    const errors = errorsOf(rig.world)
    expect(errors).toHaveLength(1)
    expect(errors[0]?.extras).toMatchObject({
      meta: {
        addonId: 'words',
        occurrenceKey: 'practice:1',
        stepId: 'w:haus',
        reason: 'not-taken-in-time',
      },
    })
  })

  it('an addon that was removed ends its answers at once, without a call', async () => {
    const rig = await rigged(accepted)
    await rig.answer('w:haus', 'a')
    rig.gone = true
    await rig.handover.run()
    expect(rig.calls).toEqual([])
    expect(rig.handed()).toEqual(['dead'])
    expect(errorsOf(rig.world)[0]?.extras).toMatchObject({
      meta: { reason: 'source-unavailable' },
    })
  })

  it('two requests answering one step at once give one hand-over, and a pass asked for during a pass never calls twice', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((open) => {
      release = open
    })
    const rig = await rigged(async () => {
      await gate
      return { status: 'accepted' }
    }, true)
    const statuses = await Promise.all([rig.answer('w:haus', 'a'), rig.answer('w:haus', 'b')])
    expect(statuses).toEqual([200, 200])
    // The first pass is held inside the addon's call; more passes are asked for meanwhile.
    const more = [rig.handover.run(), rig.handover.run()]
    release()
    await Promise.all(more)
    expect(rig.calls).toHaveLength(1)
    expect(rig.handed()).toEqual(['accepted'])
  })

  it('a ledger that cannot be read hands nothing over and says so; the next pass does', async () => {
    const rig = await rigged(accepted)
    await rig.answer('w:haus', 'a')
    const broken = new NcAnswerHandover({
      store: {
        due: async () => {
          throw new Error('store down')
        },
        change: async () => {
          throw new Error('store down')
        },
      },
      deliver: async () => ({ status: 'accepted' }),
      sourceGone: async () => false,
      logger: makeRecordingLogger(rig.world.logs),
      now: () => rig.world.clock.now,
    })
    await broken.run()
    expect(rig.handed()).toEqual(['pending'])
    expect(rig.world.logs.some((line) => line.message.includes('ledger could not be read'))).toBe(
      true,
    )
    await rig.handover.run()
    expect(rig.handed()).toEqual(['accepted'])
  })
})
