/**
 * planning#1504, the review of the answers route: the hub never answers 404 for a fact it lost,
 * one addon that hangs does not hold the others, the rate limit comes before the body, and a
 * key raised again starts with no answers.
 *
 * Disarm, one per gate:
 *  - answer `expired` for a content row that does not parse -> "a content row the hub cannot use";
 *  - let `isRead()` be true with no store -> "an index with no store";
 *  - do not wait for the index write -> "the push of a notification that asks";
 *  - one queue for every addon -> "an addon that hangs";
 *  - warn on every pass -> "warns once";
 *  - take the rate after the body -> "over its budget is told so before its body is read";
 *  - ignore `raisedAt` -> "a key raised again";
 *  - answer `null` for an outbox row that does not parse -> "an outbox row the hub cannot read";
 *  - wait for the index write without a bound -> "a write that never ends";
 *  - read the busy addons too -> "many rows of an addon that hangs";
 *  - let an old raise's outcome through -> "an outcome of the earlier raise";
 *  - take the rate after the reads -> "a reference the hub does not know counts".
 */
import type { NotificationAnswerDeliverInput } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeRecordingLogger } from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { NcAnswerHandover } from '../content-answer-handover.js'
import {
  ANSWERS_NEW_RAISE_AFTER_MS,
  type AnswerLedgerStep,
  answerIdOf,
  NcAnswerRateLimiter,
} from '../content-answers.js'
import { ANSWERS_DUE_SCAN_LIMIT, NcContentAnswersStore } from '../content-answers-store.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import type { DeliveryIndexStore } from '../delivery-index-store.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import {
  type AskWorld,
  answersPlane,
  callPlane,
  closeAskServers,
  makeAskWorld,
} from './support/ask-world.js'
import { ncTable } from './support/nc-test-deps.js'

afterEach(closeAskServers)

const unavailable = [503, { reason: 'unavailable' }]
const pathOf = (world: AskWorld) =>
  `/${(world.sends[0]?.notification.content ?? '').slice('content/'.length)}/answers`
const body = (world: AskWorld) =>
  JSON.stringify({ answers: [{ step: 'w:haus', choice: 'b', at: world.clock.now }] })
const replyOf = (reply: { status: number; text: string }) => [reply.status, JSON.parse(reply.text)]
const pending = (step: string, now: number): AnswerLedgerStep => ({
  step,
  choice: 'a',
  at: now,
  savedAt: now,
  handed: 'pending',
  attempts: 0,
  nextAttemptAt: now,
})
const ledgerOf = (world: AskWorld) =>
  new NcContentAnswersStore({
    records: world.records.records,
    logger: makeRecordingLogger(world.logs),
  })

async function asked(): Promise<AskWorld> {
  const world = makeAskWorld()
  await world.raiseAndSend({ recipients: [{ kind: 'target', targetId: 'phone-ann' }] })
  return world
}

/** Rewrite the stored content rows of the world. */
async function rewriteContent(
  world: AskWorld,
  change: (row: Record<string, unknown>) => unknown,
): Promise<void> {
  const rows = world.records.records.kind(ncDurableRecordKinds['review-sets'])
  for (const [id, data] of ncTable(world.records, 'review-sets')) {
    await rows.put({ id, data: { ...data, row: change(Object(data['row'])) } })
  }
}

describe('a fact the hub lost is "cannot know", never 404', () => {
  it('a content row the hub cannot use (does not parse, or is not ready) answers 503', async () => {
    for (const change of [
      () => ({ broken: true }),
      (row: Record<string, unknown>) => ({ ...row, ready: false }),
    ]) {
      const world = await asked()
      await rewriteContent(world, change)
      const plane = answersPlane(world)
      const post = await callPlane(plane, pathOf(world), 'ann', {
        method: 'POST',
        body: body(world),
      })
      expect(replyOf(post)).toEqual(unavailable)
      expect(replyOf(await callPlane(plane, pathOf(world), 'ann'))).toEqual(unavailable)
    }
  })

  it('an index with no store, or whose read threw, has read nothing', async () => {
    expect(new NcDeliveryIndex(() => 0).isRead()).toBe(false)
    const store: DeliveryIndexStore = {
      load: async () => {
        throw new Error('the store did not answer')
      },
      hasAnswered: () => true,
      settled: async () => undefined,
      save: () => undefined,
      remove: () => undefined,
    }
    const index = new NcDeliveryIndex(() => 0, store)
    await expect(index.hydrate()).rejects.toThrow()
    expect(index.isRead()).toBe(false)
  })

  it('the push of a notification that asks leaves only once its delivery is stored; any other does not wait', async () => {
    const world = makeAskWorld()
    let stored: () => void = () => undefined
    const written = new Promise<void>((done) => {
      stored = done
    })
    world.index.attach(
      {
        load: async () => [],
        hasAnswered: () => true,
        settled: () => written,
        save: () => undefined,
        remove: () => undefined,
      },
      makeRecordingLogger(world.logs),
    )
    await world.raiseAndSend({
      occurrenceKey: 'plain:1',
      content: undefined,
      recipients: [{ kind: 'target', targetId: 'phone-ann' }],
    })
    expect(world.sends).toHaveLength(1)
    const sending = world.raiseAndSend({ recipients: [{ kind: 'target', targetId: 'phone-ann' }] })
    await new Promise((later) => setTimeout(later, 30))
    expect(world.sends).toHaveLength(1)
    stored()
    await sending
    expect(world.sends).toHaveLength(2)
  })
})

describe('the hand-over, one queue per addon', () => {
  it('an addon that hangs does not hold the answers of another, and its own call ends as a failed attempt', async () => {
    const world = makeAskWorld()
    const ledger = ledgerOf(world)
    const owner = (addonId: string, occurrenceKey: string) => ({
      addonId,
      occurrenceKey,
      userId: 'ann',
    })
    const add = (addonId: string, key: string) =>
      ledger.change(owner(addonId, key), () => ({
        steps: [pending('w:haus', world.clock.now)],
        value: undefined,
      }))
    await add('slow', 'k1')
    await add('fast', 'k1')
    const calls: string[] = []
    const handover = new NcAnswerHandover({
      store: ledger,
      deliver: (addonId: string, input: NotificationAnswerDeliverInput) => {
        calls.push(`${addonId}:${input.occurrenceKey}`)
        return addonId === 'slow'
          ? new Promise(() => undefined)
          : Promise.resolve({ status: 'accepted' })
      },
      logger: makeRecordingLogger(world.logs),
      now: () => world.clock.now,
      callTimeoutMs: 1_500,
    })
    const handedOf = async (addonId: string, key: string) =>
      (await ledger.read(owner(addonId, key)))?.steps.map((step) => step.handed)
    const first = handover.run()
    await vi.waitFor(async () => expect(await handedOf('fast', 'k1')).toEqual(['accepted']))
    // The slow addon is still in its call: a later answer of the other one is handed over now.
    await add('fast', 'k2')
    void handover.run()
    await vi.waitFor(async () => expect(await handedOf('fast', 'k2')).toEqual(['accepted']))
    expect(calls.filter((call) => call.startsWith('slow'))).toHaveLength(1)
    await first
    const slow = (await ledger.read(owner('slow', 'k1')))?.steps[0]
    expect([slow?.handed, slow?.attempts]).toEqual(['pending', 1])
  })

  it('a row that does not parse warns once, not on every pass', async () => {
    const world = makeAskWorld()
    const ledger = ledgerOf(world)
    await world.records.records
      .kind(ncDurableRecordKinds['content-answers'])
      .put({ id: 'broken', data: { dueAt: 1, steps: 'nope' } })
    for (let pass = 0; pass < 3; pass += 1) expect(await ledger.due(world.clock.now)).toEqual([])
    expect(world.logs.filter((line) => line.message.includes('does not parse'))).toHaveLength(1)
  })
})

describe('the rate limit of the answers route', () => {
  it('a caller over its budget is told so before its body is read, and reading has its own budget', async () => {
    const world = await asked()
    const plane = answersPlane(world, {
      rate: new NcAnswerRateLimiter(() => world.clock.now, 1),
      readRate: new NcAnswerRateLimiter(() => world.clock.now, 1),
    })
    const post = (text: string) =>
      callPlane(plane, pathOf(world), 'ann', { method: 'POST', body: text })
    expect((await post(body(world))).status).toBe(200)
    // Not JSON: a body that was parsed would answer 400.
    const over = await post('{not json')
    expect([over.status, JSON.parse(over.text).reason]).toEqual([429, 'rate-limited'])
    expect(Number(over.retryAfter)).toBeGreaterThan(0)
    // The posts did not spend the reads, and the reads have a bound of their own.
    expect((await callPlane(plane, pathOf(world), 'ann')).status).toBe(200)
    const read = await callPlane(plane, pathOf(world), 'ann')
    expect([read.status, JSON.parse(read.text).reason]).toEqual([429, 'rate-limited'])
    expect(Number(read.retryAfter)).toBeGreaterThan(0)
  })
})

describe('the answers of a key belong to one raise of it', () => {
  it('a key raised again after the outbox forgot it starts empty, with a new answer id', async () => {
    const world = makeAskWorld()
    const ledger = ledgerOf(world)
    const first = { addonId: 'words', occurrenceKey: 'practice:1', userId: 'ann', raisedAt: 1_000 }
    const sameRaise = { ...first, raisedAt: 1_000 + 3_600_000 }
    const again = { ...first, raisedAt: 1_000 + ANSWERS_NEW_RAISE_AFTER_MS }
    await ledger.change(first, () => ({
      steps: [{ ...pending('w:haus', world.clock.now), handed: 'accepted' }],
      value: undefined,
    }))
    // Another delivery of the same raise (a second device) reads what stands.
    expect((await ledger.read(sameRaise))?.steps).toHaveLength(1)
    expect(await ledger.read(again)).toBeNull()
    const held = await ledger.change(again, (steps) => ({
      steps: [pending('w:haus', world.clock.now)],
      value: steps,
    }))
    expect(held).toEqual([])
    const stored = await ledger.read(again)
    expect(stored?.steps.map((step) => step.handed)).toEqual(['pending'])
    expect(stored?.raisedAt).toBe(again.raisedAt)
    expect(answerIdOf(again, 'w:haus')).not.toBe(answerIdOf(first, 'w:haus'))
  })
})

describe('the second review (planning#1504)', () => {
  it('an outbox row the hub cannot read is 503; one its recipient deleted is 404 `unknown`', async () => {
    const world = await asked()
    const outbox = world.records.records.kind(ncDurableRecordKinds.outbox)
    const [id, data] = [...ncTable(world.records, 'outbox')][0] ?? ['', {}]
    await outbox.put({ id, data: { ...data, status: 'nonsense' } })
    const plane = answersPlane(world)
    expect(replyOf(await callPlane(plane, pathOf(world), 'ann'))).toEqual(unavailable)
    await outbox.put({ id, data })
    expect(await world.outbox.deleteEntry(id)).toBe(true)
    expect(replyOf(await callPlane(plane, pathOf(world), 'ann'))).toEqual([
      404,
      { reason: 'unknown' },
    ])
  })

  it('a write that never ends holds a push for the bound only, says so, and holds no later push', async () => {
    const world = makeAskWorld(undefined, undefined, { askIndexWriteWaitMs: 300 })
    world.index.attach(
      {
        load: async () => [],
        hasAnswered: () => true,
        settled: () => new Promise(() => undefined),
        save: () => undefined,
        remove: () => undefined,
      },
      makeRecordingLogger(world.logs),
    )
    const to = { recipients: [{ kind: 'target', targetId: 'phone-ann' }] }
    const [first] = await world.raiseAndSend(to)
    expect(world.sends).toHaveLength(1)
    const started = Date.now()
    await world.raiseAndSend({ ...to, occurrenceKey: 'practice:2' })
    expect(world.sends).toHaveLength(2)
    expect(Date.now() - started).toBeLessThan(300)
    const said = world.logs.filter((line) =>
      line.message.includes('before its delivery was stored'),
    )
    expect(said).toHaveLength(2)
    expect(said[0]?.extras).toMatchObject({
      meta: { cause: 'index-write-not-ended', deliveryId: first },
    })
  })

  it('many rows of an addon that hangs do not keep another addon out of the read', async () => {
    const world = makeAskWorld()
    const ledger = ledgerOf(world)
    const add = (addonId: string, key: string, savedAt: number) =>
      ledger.change({ addonId, occurrenceKey: key, userId: 'ann' }, () => ({
        steps: [{ ...pending('w:haus', world.clock.now), savedAt }],
        value: undefined,
      }))
    for (let n = 0; n < ANSWERS_DUE_SCAN_LIMIT + 20; n += 1) await add('slow', `k${n}`, 1_000 + n)
    await add('fast', 'k', 900_000)
    // Without the busy addon the read reaches the other one, oldest saved first.
    const free = await ledger.due(world.clock.now, new Set(['slow']))
    expect(free.map((row) => row.addonId)).toEqual(['fast'])
    const all = await ledger.due(world.clock.now)
    expect(all).toHaveLength(ANSWERS_DUE_SCAN_LIMIT)
    const calls: string[] = []
    const handover = new NcAnswerHandover({
      store: ledger,
      deliver: (addonId: string) => {
        calls.push(addonId)
        return addonId === 'slow'
          ? new Promise(() => undefined)
          : Promise.resolve({ status: 'accepted' })
      },
      logger: makeRecordingLogger(world.logs),
      now: () => world.clock.now,
      callTimeoutMs: 60_000,
    })
    void handover.run()
    await vi.waitFor(() => expect(calls).toContain('fast'))
  })

  it('an outcome of the earlier raise does not land on the answers of the later one, and the take-over says what it dropped', async () => {
    const world = makeAskWorld()
    const ledger = ledgerOf(world)
    const first = { addonId: 'words', occurrenceKey: 'practice:1', userId: 'ann', raisedAt: 1_000 }
    const again = { ...first, raisedAt: 1_000 + ANSWERS_NEW_RAISE_AFTER_MS }
    const waiting = () => ({ steps: [pending('w:haus', world.clock.now)], value: undefined })
    await ledger.change(first, waiting)
    await ledger.change(again, waiting)
    const said = world.logs.filter((line) => line.message.includes('raised again'))
    expect(said).toHaveLength(1)
    expect(said[0]?.extras).toMatchObject({
      meta: { addonId: 'words', occurrenceKey: 'practice:1', neverHandedOver: ['w:haus'] },
    })
    await expect(
      ledger.change(first, (held) => ({
        steps: held.map((step) => ({ ...step, handed: 'accepted' as const })),
        value: undefined,
      })),
    ).rejects.toThrow('raised again')
    expect((await ledger.read(again))?.steps.map((step) => step.handed)).toEqual(['pending'])
  })

  it('a reference the hub does not know counts against the budget, before any read', async () => {
    const world = await asked()
    const plane = answersPlane(world, {
      readRate: new NcAnswerRateLimiter(() => world.clock.now, 1),
      indexRead: async () => {
        throw new Error('no read is made for a caller over its budget')
      },
    })
    const stranger = pathOf(world).replace(/.(?=\/answers$)/, (last) => (last === 'A' ? 'B' : 'A'))
    const read = (path: string) => callPlane(plane, path, 'ann')
    expect((await read(pathOf(world))).status).toBe(200)
    const over = await read(stranger)
    expect([over.status, JSON.parse(over.text).reason]).toEqual([429, 'rate-limited'])
  })
})
