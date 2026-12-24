/**
 * planning#1504: a tapped choice of a raised notification is kept on the hub and handed to the
 * addon that raised it, through `POST action/<dlv>/c.<id>`.
 *
 * Disarm, one per gate:
 *  - mint a grant for the choice instead of judging the row -> "after a hub restart" fails (the
 *    registry of the new centre is empty);
 *  - skip the owner check of the lookup -> "a stranger" fails;
 *  - write the choice without reading what stands -> "another choice" and "the person's other
 *    phone" fail;
 *  - answer an unknown reference before asking whether the index was read -> "before the index
 *    is read" fails (404);
 *  - route a `c.` code past the row check -> "a row no addon raised" and "a choice the row never
 *    offered" fail;
 *  - drop the limiter -> "the 61st request" fails;
 *  - derive the answer id from the attempt -> "throws twice, then accepts" fails;
 *  - drop the choice from `change` of the ledger (the answers route) or the steps from the
 *    choice's change -> "both reach the addon" fails;
 *  - answer 404 for a read that threw -> "a row or a ledger that cannot be read" fails;
 *  - read a tombstone as a lost row -> "a delivery its recipient deleted" fails (503).
 */
import type {
  NotificationAnswerDeliverInput,
  NotificationAnswerDeliverOutput,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeRecordingLogger } from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { type NcActionGrant, NcActionTokenRegistry } from '../action-token.js'
import { ANSWER_HANDOVER_BACKOFF_MS, NcAnswerHandover } from '../content-answer-handover.js'
import { ANSWERS_RATE_MAX, NcAnswerRateLimiter } from '../content-answers.js'
import { NcContentAnswersStore } from '../content-answers-store.js'
import { DELIVERY_INDEX_MAX, NcDeliveryIndex } from '../delivery-index.js'
import { type DeliveryIndexStore, NcDeliveryIndexStore } from '../delivery-index-store.js'
import { choiceRowOf, type NcRaiseChoicePorts } from '../raise-choice-plane.js'
import { createRuleActionHandler } from '../rule-action-plane.js'
import {
  type AskWorld,
  type Reply,
  answersPlane,
  answersPorts,
  callPlane,
  closeAskServers,
  makeAskWorld,
} from './support/ask-world.js'
import { ncTable } from './support/nc-test-deps.js'

afterEach(closeAskServers)

const AT = 1_798_100_000_000
const CHOICES = [
  { id: 'h1', label: 'In 1 hour' },
  { id: 'tomorrow', label: 'Tomorrow morning' },
]
type Deliver = (input: NotificationAnswerDeliverInput) => Promise<NotificationAnswerDeliverOutput>
const accepted: Deliver = async () => ({ status: 'accepted' })

interface PlaneOptions {
  readonly ports?: Partial<NcRaiseChoicePorts> | null
  readonly indexRead?: () => Promise<boolean>
  readonly index?: NcDeliveryIndex
}

interface Rig {
  readonly world: AskWorld
  /** The opaque reference the push named the delivery by. */
  readonly ref: string
  readonly calls: NotificationAnswerDeliverInput[]
  readonly handover: NcAnswerHandover
  readonly run: ReturnType<typeof vi.fn>
  ports(): NcRaiseChoicePorts
  tap(choice: string, userId?: string, options?: PlaneOptions): Promise<Reply>
  /** The one stored ledger row, as it was written. */
  stored(): Record<string, unknown> | undefined
}

const json = (reply: Reply): unknown => JSON.parse(reply.text)
const answer = (reply: Reply): readonly [number, unknown] => [reply.status, json(reply)]

function rigOver(world: AskWorld, ref: string, respond: Deliver): Rig {
  const calls: NotificationAnswerDeliverInput[] = []
  const ledger = new NcContentAnswersStore({
    records: world.records.records,
    logger: makeRecordingLogger(world.logs),
  })
  const handover = new NcAnswerHandover({
    store: ledger,
    deliver: (_addonId, input) => {
      calls.push(input)
      return respond(input)
    },
    logger: makeRecordingLogger(world.logs),
    now: () => world.clock.now,
  })
  const rate = new NcAnswerRateLimiter(() => world.clock.now)
  const run = vi.fn(async (_grant: NcActionGrant) => undefined)
  const ports = (): NcRaiseChoicePorts => ({
    raiseOf: async (deliveryId) => choiceRowOf(await world.outbox.readRowState(deliveryId)),
    changeRow: (owner, decide) => ledger.changeRow(owner, decide),
  })
  return {
    world,
    ref,
    calls,
    handover,
    run,
    ports,
    tap: (choice, userId = 'ann', options = {}) => {
      const built = options.ports === null ? null : { ...ports(), ...options.ports }
      const index = options.index ?? world.index
      const plane = createRuleActionHandler({
        index,
        registry: new NcActionTokenRegistry(() => world.clock.now),
        run,
        logger: makeRecordingLogger(world.logs),
        choices: {
          choices: () => built,
          rate,
          now: () => world.clock.now,
          indexRead:
            options.indexRead ??
            (async () => {
              if (!index.isRead()) await index.hydrate()
              return index.isRead()
            }),
        },
      })
      return callPlane(plane, `/${ref}/${encodeURIComponent(`c.${choice}`)}`, userId, {
        method: 'POST',
      })
    },
    stored: () => [...ncTable(world.records, 'content-answers').values()][0],
  }
}

async function rigged(
  respond: Deliver = accepted,
  input: Record<string, unknown> = {},
): Promise<Rig> {
  const world = makeAskWorld()
  await world.raiseAndSend({
    recipients: [{ kind: 'target', targetId: 'phone-ann' }],
    content: undefined,
    choices: CHOICES,
    ...input,
  })
  world.clock.now = AT
  return rigOver(world, world.sends[0]?.notification.deliveryRef ?? '', respond)
}

describe('a tapped choice of a raised notification (planning#1504)', () => {
  it('the first choice is saved and handed to the addon, once, as kind `choice`', async () => {
    const rig = await rigged()
    expect(answer(await rig.tap('h1'))).toEqual([200, { ok: true, status: 'saved' }])
    await rig.handover.run()
    await rig.handover.run()
    expect(rig.calls).toEqual([
      {
        answerId: expect.stringMatching(/^[0-9a-f]{40}$/),
        kind: 'choice',
        occurrenceKey: 'practice:1',
        userId: 'ann',
        choiceId: 'h1',
        answeredAt: AT,
        attempt: 1,
      },
    ])
    expect(rig.stored()?.['choice']).toMatchObject({ choice: 'h1', at: AT, handed: 'accepted' })
    expect(rig.run).not.toHaveBeenCalled()
    // What the route logs names the choice by its id, never by its label.
    expect(JSON.stringify(rig.world.logs)).not.toContain('In 1 hour')
  })

  it('a saved choice starts its hand-over without waiting for a pass', async () => {
    const rig = await rigged()
    await rig.tap('h1', 'ann', { ports: { saved: () => void rig.handover.run() } })
    await vi.waitFor(() => expect(rig.calls).toHaveLength(1))
  })

  it("the same choice from the person's other phone is `already`, and causes no second hand-over", async () => {
    const rig = await rigged()
    await rig.tap('h1')
    await rig.handover.run()
    expect(answer(await rig.tap('h1'))).toEqual([200, { ok: true, status: 'already' }])
    await rig.handover.run()
    expect(rig.calls).toHaveLength(1)
  })

  it('another choice than the one that stands is 409 with the one that stands', async () => {
    const rig = await rigged()
    await rig.tap('h1')
    expect(answer(await rig.tap('tomorrow'))).toEqual([
      409,
      { reason: 'already-used', choice: 'h1' },
    ])
    await rig.handover.run()
    expect(rig.calls.map((call) => call.choiceId)).toEqual(['h1'])
  })

  it('two taps at once on two choices: one is saved, the other is told which one stands', async () => {
    const rig = await rigged()
    const replies = await Promise.all([rig.tap('h1'), rig.tap('tomorrow')])
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409])
    await rig.handover.run()
    expect(rig.calls).toHaveLength(1)
  })

  it('a stranger is told what an unknown delivery is told, and nothing is kept', async () => {
    const rig = await rigged()
    expect(answer(await rig.tap('h1', 'bob'))).toEqual([404, { reason: 'unknown' }])
    expect(rig.stored()).toBeUndefined()
  })

  it('a choice the row never offered is an unknown action', async () => {
    const rig = await rigged()
    expect(answer(await rig.tap('never'))).toEqual([404, { reason: 'unknown-action' }])
    expect(rig.stored()).toBeUndefined()
  })

  it('a `c.` code on a delivery of a row no addon raised runs nothing', async () => {
    const rig = await rigged()
    const ruleRef = rig.world.index.register({
      deliveryId: 'rule-row-1',
      ownerUserId: 'ann',
      cameraDeviceId: 12,
      media: [],
      actionCodes: ['c.h1'],
    })
    const onRule = rigOver(rig.world, ruleRef, accepted)
    const notRaised = { raiseOf: async () => ({ row: 'not-raised' as const }) }
    expect(answer(await onRule.tap('h1', 'ann', { ports: notRaised }))).toEqual([
      404,
      { reason: 'unknown-action' },
    ])
    expect(onRule.run).not.toHaveBeenCalled()
    expect(onRule.stored()).toBeUndefined()
  })

  it('a row that is gone while its delivery is known, and a delivery a cap dropped within its day, are 503', async () => {
    const rig = await rigged()
    const unavailable = [503, { reason: 'unavailable' }]
    const orphan = rig.world.index.register({ deliveryId: 'no-row', ownerUserId: 'ann', media: [] })
    expect(answer(await rigOver(rig.world, orphan, accepted).tap('h1'))).toEqual(unavailable)
    for (let n = 0; n <= DELIVERY_INDEX_MAX; n += 1) {
      rig.world.index.register({ deliveryId: `cam-${n}`, ownerUserId: 'bob', media: [] })
    }
    const trimmed = rigOver(rig.world, orphan, accepted)
    expect(answer(await trimmed.tap('h1'))).toEqual(unavailable)
    expect(answer(await trimmed.tap('h1', 'bob'))).toEqual([404, { reason: 'unknown' }])
    rig.world.clock.now += 24 * 3_600_000
    expect(answer(await trimmed.tap('h1'))).toEqual([404, { reason: 'expired' }])
    expect(rig.stored()).toBeUndefined()
  })

  it('a delivery its recipient deleted is 404 `unknown`, as on the answers route, and nothing is kept', async () => {
    const rig = await rigged()
    const [id] = [...ncTable(rig.world.records, 'outbox').keys()]
    expect(await rig.world.outbox.deleteEntry(id ?? '')).toBe(true)
    expect(answer(await rig.tap('h1'))).toEqual([404, { reason: 'unknown' }])
    expect(rig.stored()).toBeUndefined()
  })

  it('after a hub restart the tap is answered from what was stored', async () => {
    const before = makeAskWorld()
    const log = makeSilentLogger()
    before.index.attach(
      new NcDeliveryIndexStore({ records: before.records.records, logger: log }),
      log,
    )
    await before.raiseAndSend({
      recipients: [{ kind: 'target', targetId: 'phone-ann' }],
      content: undefined,
      choices: CHOICES,
    })
    const ref = before.sends[0]?.notification.deliveryRef ?? ''
    await vi.waitFor(() => expect(ncTable(before.records, 'delivery-index').size).toBe(1))
    // The hub restarted: a new centre over the same stores, nothing held in memory.
    const after = makeAskWorld(before.records, before.clock)
    after.index.attach(
      new NcDeliveryIndexStore({ records: after.records.records, logger: log }),
      log,
    )
    await after.index.hydrate()
    after.clock.now = AT
    const rig = rigOver(after, ref, accepted)
    expect(answer(await rig.tap('h1'))).toEqual([200, { ok: true, status: 'saved' }])
    await rig.handover.run()
    expect(rig.calls.map((call) => [call.kind, call.choiceId])).toEqual([['choice', 'h1']])
  })

  it('before the index is read after a restart the tap is 503, and 404 only once it was read', async () => {
    const rig = await rigged()
    let answered = false
    const store: DeliveryIndexStore = {
      load: async () => [],
      hasAnswered: () => answered,
      save: () => undefined,
      remove: () => undefined,
      settled: async () => undefined,
    }
    const index = new NcDeliveryIndex(() => rig.world.clock.now, store)
    expect(answer(await rig.tap('h1', 'ann', { index }))).toEqual([503, { reason: 'unavailable' }])
    // The centre's own re-read is asked, and its word is taken.
    const asked = vi.fn(async () => false)
    expect((await rig.tap('h1', 'ann', { index, indexRead: asked })).status).toBe(503)
    expect(asked).toHaveBeenCalledTimes(1)
    answered = true
    expect(answer(await rig.tap('h1', 'ann', { index }))).toEqual([404, { reason: 'unknown' }])
    expect(rig.stored()).toBeUndefined()
  })

  it('the 61st request of a person in a minute is 429 with retry-after, and a minute later it is taken', async () => {
    const rig = await rigged()
    for (let i = 0; i < ANSWERS_RATE_MAX; i++) {
      expect((await rig.tap('h1')).status).toBe(200)
    }
    const over = await rig.tap('h1')
    expect(answer(over)).toEqual([429, { reason: 'rate-limited' }])
    expect(Number(over.retryAfter)).toBeGreaterThan(0)
    rig.world.clock.now += 60_001
    expect((await rig.tap('h1')).status).toBe(200)
  })

  it('a row or a ledger that cannot be read, and a node that keeps no answers, are 503, never 404', async () => {
    const rig = await rigged()
    const down = async (): Promise<never> => {
      throw new Error('store down')
    }
    const unavailable = [503, { reason: 'unavailable' }]
    expect(answer(await rig.tap('h1', 'ann', { ports: { raiseOf: down } }))).toEqual(unavailable)
    expect(answer(await rig.tap('h1', 'ann', { ports: { changeRow: down } }))).toEqual(unavailable)
    expect(answer(await rig.tap('h1', 'ann', { ports: null }))).toEqual(unavailable)
    expect(rig.stored()).toBeUndefined()
    // The same tap, once the stores answer, is saved.
    expect(answer(await rig.tap('h1'))).toEqual([200, { ok: true, status: 'saved' }])
  })

  it('an addon that throws twice, then accepts, is called three times with one answer id', async () => {
    let failures = 2
    const rig = await rigged(async () => {
      if (failures-- > 0) throw new Error('restarting')
      return { status: 'accepted' }
    })
    await rig.tap('h1')
    await rig.handover.run()
    rig.world.clock.now += ANSWER_HANDOVER_BACKOFF_MS[0] ?? 0
    await rig.handover.run()
    rig.world.clock.now += ANSWER_HANDOVER_BACKOFF_MS[1] ?? 0
    await rig.handover.run()
    await rig.handover.run()
    expect(rig.calls.map((call) => call.attempt)).toEqual([1, 2, 3])
    expect(new Set(rig.calls.map((call) => call.answerId)).size).toBe(1)
    expect(rig.calls.every((call) => call.answeredAt === AT && call.kind === 'choice')).toBe(true)
    expect(rig.stored()?.['choice']).toMatchObject({ handed: 'accepted', attempts: 2 })
  })

  it('a person who answers a word and taps a choice: both reach the addon, whichever came first', async () => {
    for (const choiceFirst of [true, false]) {
      // The contract example asks `w:haus`; the same raise offers the choices.
      const asking = makeAskWorld()
      await asking.raiseAndSend({
        recipients: [{ kind: 'target', targetId: 'phone-ann' }],
        choices: CHOICES,
      })
      asking.clock.now = AT
      const both = rigOver(asking, asking.sends[0]?.notification.deliveryRef ?? '', accepted)
      const path = `/${(asking.sends[0]?.notification.content ?? '').slice('content/'.length)}/answers`
      const word = () =>
        callPlane(answersPlane(asking, { ports: answersPorts(asking) }), path, 'ann', {
          method: 'POST',
          body: JSON.stringify({ answers: [{ step: 'w:haus', choice: 'a', at: AT }] }),
        })
      if (choiceFirst) {
        expect((await both.tap('h1')).status).toBe(200)
        expect((await word()).status).toBe(200)
      } else {
        expect((await word()).status).toBe(200)
        expect((await both.tap('h1')).status).toBe(200)
      }
      const row = both.stored()
      expect(row?.['choice']).toMatchObject({ choice: 'h1', handed: 'pending' })
      expect(row?.['steps']).toMatchObject([{ step: 'w:haus', choice: 'a', handed: 'pending' }])
      await both.handover.run()
      expect(both.calls.map((call) => call.kind).sort()).toEqual(['choice', 'step'])
      expect(new Set(both.calls.map((call) => call.answerId)).size).toBe(2)
      expect(both.calls.find((call) => call.kind === 'step')?.stepId).toBe('w:haus')
      expect(both.calls.find((call) => call.kind === 'choice')?.stepId).toBeUndefined()
      const handed = both.stored()
      expect(handed?.['choice']).toMatchObject({ handed: 'accepted' })
      expect(handed?.['steps']).toMatchObject([{ handed: 'accepted' }])
      expect(handed?.['dueAt']).toBe(0)
    }
  })
})
