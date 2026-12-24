/**
 * planning#1504 (review of D1237): a `saved` answer is not given up before it was tried, and a
 * delivery that asks is not lost to a cap while the phone may still answer it.
 *
 * Disarm, one per gate:
 *  - bound the retries from the tap (`step.at`) -> "posted late" fails (dead after one failure);
 *  - apply the 24 h bound to a step never tried -> "never given up untried" fails;
 *  - trim a delivery that asks like any other -> "2000 later deliveries" fails (404 expired);
 *  - drop a content that asks at the cap -> "500 later contents" fails;
 *  - answer a trimmed, not aged delivery `expired` -> "trimmed before its day" fails (404).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { makeRecordingLogger } from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { ANSWER_HANDOVER_WINDOW_MS, NcAnswerHandover } from '../content-answer-handover.js'
import { NcContentAnswersStore } from '../content-answers-store.js'
import { buildContentSet, CONTENT_SET_MAX } from '../content-set.js'
import { DELIVERY_INDEX_MAX } from '../delivery-index.js'
import {
  type AskWorld,
  answersPlane,
  callPlane,
  closeAskServers,
  makeAskWorld,
} from './support/ask-world.js'
import { ncTable } from './support/nc-test-deps.js'

afterEach(closeAskServers)

const HOUR_MS = 3_600_000
const pathOf = (world: AskWorld) =>
  `/${(world.sends[0]?.notification.content ?? '').slice('content/'.length)}/answers`
const handedOf = (world: AskWorld) =>
  [...ncTable(world.records, 'content-answers').values()].flatMap((row) =>
    Array.isArray(row['steps']) ? row['steps'].map((step) => Object(step).handed) : [],
  )
const errorsOf = (world: AskWorld) => world.logs.filter((line) => line.level === 'error')
const post = (at: number) => JSON.stringify({ answers: [{ step: 'w:haus', choice: 'b', at }] })

async function asked(): Promise<AskWorld> {
  const world = makeAskWorld()
  await world.raiseAndSend({ recipients: [{ kind: 'target', targetId: 'phone-ann' }] })
  return world
}

function handoverOf(world: AskWorld, deliver: () => Promise<{ status: 'accepted' }>) {
  return new NcAnswerHandover({
    store: new NcContentAnswersStore({
      records: world.records.records,
      logger: makeRecordingLogger(world.logs),
    }),
    deliver,
    sourceGone: async () => false,
    logger: makeRecordingLogger(world.logs),
    now: () => world.clock.now,
  })
}

describe('a saved answer is tried before it is given up', () => {
  it('an answer tapped offline and posted 23 h 55 later is retried from when the hub saved it', async () => {
    const world = await asked()
    const sentAt = world.clock.now
    let calls = 0
    const handover = handoverOf(world, async () => {
      calls += 1
      if (calls === 1) throw new Error('restarting')
      return { status: 'accepted' }
    })
    world.clock.now = sentAt + 23 * HOUR_MS + 55 * 60_000
    const answer = await callPlane(answersPlane(world), pathOf(world), 'ann', {
      method: 'POST',
      body: post(sentAt + 60_000),
    })
    expect(answer.status).toBe(200)
    expect(answer.text).toContain('"saved"')
    await handover.run()
    world.clock.now += 6 * 60_000
    await handover.run()
    expect(calls).toBe(2)
    expect(handedOf(world)).toEqual(['accepted'])
    expect(errorsOf(world)).toEqual([])
  })

  it('an answer is never given up untried, however long the hub was away', async () => {
    const world = await asked()
    let calls = 0
    const handover = handoverOf(world, async () => {
      calls += 1
      return { status: 'accepted' }
    })
    world.clock.now += 60_000
    await callPlane(answersPlane(world), pathOf(world), 'ann', {
      method: 'POST',
      body: post(world.clock.now),
    })
    world.clock.now += ANSWER_HANDOVER_WINDOW_MS + HOUR_MS
    await handover.run()
    expect(calls).toBe(1)
    expect(handedOf(world)).toEqual(['accepted'])
  })
})

describe('a delivery that asks outlives the caps for its day', () => {
  it('2000 later deliveries do not push it out: its answer is saved', async () => {
    const world = await asked()
    world.clock.now += 60_000
    for (let n = 0; n <= DELIVERY_INDEX_MAX; n += 1) {
      world.index.register({ deliveryId: `cam-${n}`, ownerUserId: 'bob', media: [] })
    }
    const answer = await callPlane(answersPlane(world), pathOf(world), 'ann', {
      method: 'POST',
      body: post(world.clock.now),
    })
    expect(answer.status).toBe(200)
    expect(answer.text).toContain('"saved"')
  })

  it('500 later contents do not push its content out', async () => {
    const world = await asked()
    world.clock.now += 60_000
    for (let n = 0; n <= CONTENT_SET_MAX; n += 1) {
      const bytes = Buffer.from('{"v":1}')
      await world.store.ensureContent(
        buildContentSet({
          deliveryId: `other-${n}`,
          deviceId: 0,
          bytes: bytes.byteLength,
          now: world.clock.now + n,
        }),
        bytes,
      )
    }
    const answer = await callPlane(answersPlane(world), pathOf(world), 'ann', {
      method: 'POST',
      body: post(world.clock.now),
    })
    expect(answer.status).toBe(200)
  })

  it('a delivery trimmed before its day is over is "cannot know" (503), and `expired` once it has aged', async () => {
    const world = makeAskWorld()
    const ref = world.index.register({ deliveryId: 'plain', ownerUserId: 'ann', media: [] })
    for (let n = 0; n <= DELIVERY_INDEX_MAX; n += 1) {
      world.index.register({ deliveryId: `cam-${n}`, ownerUserId: 'bob', media: [] })
    }
    const plane = answersPlane(world)
    const early = await callPlane(plane, `/${ref}/answers`, 'ann', { method: 'GET' })
    expect(early.status).toBe(503)
    expect(JSON.parse(early.text)).toEqual({ reason: 'unavailable' })
    // A stranger still learns nothing.
    const stranger = await callPlane(plane, `/${ref}/answers`, 'bob', { method: 'GET' })
    expect(stranger.status).toBe(404)
    world.clock.now += 24 * HOUR_MS
    const late = await callPlane(plane, `/${ref}/answers`, 'ann', { method: 'GET' })
    expect(late.status).toBe(404)
    expect(JSON.parse(late.text)).toEqual({ reason: 'expired' })
  })
})
