/**
 * planning#1504: `content/<dlv>/answers`, the ledger behind it, and the rule the phone depends
 * on: a 404 makes it DROP its queued answers, a 503 or a 429 makes it keep them. So a 404 is
 * never the answer to a read that failed or has not happened yet.
 *
 * Disarm, one per gate:
 *  - save without reading what stands -> "the first answer of a step stands" fails (saved twice);
 *  - key the ledger by delivery -> "another delivery of the same occurrence" fails;
 *  - keep the ledger in memory -> "a new ledger over the same store" fails;
 *  - answer `unknown` while the index is unread -> "an index not read yet" fails (404);
 *  - let a thrown read fall to `unknown` -> the "failed read" cases fail (404);
 *  - drop the per-row order of `change` -> "two requests at once" fails (two saved).
 */
import type { DefinedRecordKind, RecordsAccess } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { ANSWERS_RATE_MAX } from '../content-answers.js'
import type { DeliveryIndexStore } from '../delivery-index-store.js'
import { DELIVERY_INDEX_TTL_MS, NcDeliveryIndex } from '../delivery-index.js'
import {
  ASK_T0,
  type AskWorld,
  answersPlane,
  answersPorts,
  askVectors,
  callPlane,
  closeAskServers,
  makeAskWorld,
  type Reply,
} from './support/ask-world.js'
import { ncTable } from './support/nc-test-deps.js'

afterEach(closeAskServers)

const AT = 1_798_100_000_000

interface Sent {
  readonly world: AskWorld
  /** `/<ref>/answers` of each delivery, in the order they were sent. */
  readonly paths: readonly string[]
}

/** The contract example raised for Ann (a phone and a tablet) and sent. */
async function sent(input: Record<string, unknown> = {}, world = makeAskWorld()): Promise<Sent> {
  await world.raiseAndSend(input)
  const paths = world.sends.map(
    (send) => `/${(send.notification.content ?? '').slice('content/'.length)}/answers`,
  )
  world.clock.now = AT + 10_000
  return { world, paths }
}

const post = (world: AskWorld, path: string, body: unknown, user: string | null = 'ann') =>
  callPlane(answersPlane(world), path, user, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

/** The world's records with a read that takes a moment to come back, as a real store's does. */
function slowReads(world: AskWorld): Pick<RecordsAccess, 'kind'> {
  return {
    kind: <S extends z.ZodType>(definition: DefinedRecordKind<S>) => {
      const handle = world.records.records.kind(definition)
      return new Proxy(handle, {
        get(target, prop) {
          if (prop === 'get') {
            return async (id: string) => {
              // What was read is a moment old by the time the caller holds it.
              const row = await target.get(id)
              await new Promise((done) => setTimeout(done, 5))
              return row
            }
          }
          const value: unknown = Reflect.get(target, prop, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
}

const one = (step: string, choice: string, at = AT) => ({ answers: [{ step, choice, at }] })
const json = (reply: Reply): unknown => JSON.parse(reply.text)

describe('content/<dlv>/answers (planning#1504)', () => {
  it('answers the contract examples: saved, already with the choice that stands, an unknown step refused; GET reads the state back', async () => {
    const { world, paths } = await sent({ recipients: [{ kind: 'target', targetId: 'phone-ann' }] })
    const path = paths[0] ?? ''
    const first = await post(world, path, askVectors()['answersRequest'])
    expect(first.status).toBe(200)
    expect(json(first)).toEqual({ results: [{ step: 'w:haus', status: 'saved', choice: 'a' }] })
    expect(json(await callPlane(answersPlane(world), path, 'ann'))).toEqual(
      askVectors()['answersState'],
    )
    await post(world, path, one('p:warten-auf', 'a', AT + 1_000))
    const again = await post(world, path, {
      answers: [
        { step: 'w:haus', choice: 'a', at: AT },
        { step: 'p:warten-auf', choice: 'c', at: AT + 4_000 },
        { step: 'x', choice: 'a', at: AT + 5_000 },
      ],
    })
    expect(again.status).toBe(200)
    const expected = Object(askVectors()['answersResponse'])
    expect(json(again)).toEqual({
      results: [{ step: 'w:haus', status: 'already', choice: 'a' }, ...expected.results.slice(1)],
    })
  })

  it('the first answer of a step stands: a second one is a 200 `already` with the first choice, and the ledger keeps one entry', async () => {
    const { world, paths } = await sent()
    const path = paths[0] ?? ''
    expect(json(await post(world, path, one('w:haus', 'a')))).toEqual({
      results: [{ step: 'w:haus', status: 'saved', choice: 'a' }],
    })
    const second = await post(world, path, one('w:haus', 'b'))
    expect(second.status).toBe(200)
    expect(json(second)).toEqual({ results: [{ step: 'w:haus', status: 'already', choice: 'a' }] })
    const rows = [...ncTable(world.records, 'content-answers').values()]
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      addonId: 'words',
      occurrenceKey: 'practice:1',
      userId: 'ann',
      steps: [{ step: 'w:haus', choice: 'a', correct: false, handed: 'pending', attempts: 0 }],
    })
  })

  it('another delivery of the same occurrence to the same person meets the same first answer', async () => {
    const { world, paths } = await sent()
    expect(paths).toHaveLength(2)
    await post(world, paths[0] ?? '', one('w:haus', 'b'))
    const other = await post(world, paths[1] ?? '', one('w:haus', 'c'))
    expect(json(other)).toEqual({ results: [{ step: 'w:haus', status: 'already', choice: 'b' }] })
    expect(json(await callPlane(answersPlane(world), paths[1] ?? '', 'ann'))).toMatchObject({
      answers: [{ step: 'w:haus', choice: 'b' }],
    })
  })

  it('a new ledger over the same store (the hub restarted) still answers `already`', async () => {
    const { world, paths } = await sent()
    const path = paths[0] ?? ''
    await post(world, path, one('w:haus', 'b'))
    const restarted = answersPlane(world, { ports: answersPorts(world) })
    const reply = await callPlane(restarted, path, 'ann', {
      method: 'POST',
      body: JSON.stringify(one('w:haus', 'a')),
    })
    expect(reply.status).toBe(200)
    expect(json(reply)).toEqual({ results: [{ step: 'w:haus', status: 'already', choice: 'b' }] })
  })

  it('two people answer the same occurrence apart, and a stranger or nobody is told nothing', async () => {
    const { world, paths } = await sent({
      recipients: [
        { kind: 'target', targetId: 'phone-ann' },
        { kind: 'target', targetId: 'phone-bob' },
      ],
    })
    const [annPath = '', bobPath = ''] = paths
    await post(world, annPath, one('w:haus', 'a'))
    expect(json(await post(world, bobPath, one('w:haus', 'b'), 'bob'))).toEqual({
      results: [{ step: 'w:haus', status: 'saved', choice: 'b' }],
    })
    const stranger = await post(world, annPath, one('w:haus', 'c'), 'bob')
    expect([stranger.status, json(stranger)]).toEqual([404, { reason: 'unknown' }])
    const read = await callPlane(answersPlane(world), annPath, 'bob')
    expect([read.status, json(read)]).toEqual([404, { reason: 'unknown' }])
    const nobody = await post(world, annPath, one('w:haus', 'c'), null)
    expect([nobody.status, json(nobody)]).toEqual([401, { reason: 'no-caller' }])
    const put = await callPlane(answersPlane(world), annPath, 'ann', { method: 'PUT', body: '{}' })
    expect(put.status).toBe(405)
  })

  it('refuses a choice the step does not have, and judges each answer of a request on its own', async () => {
    const { world, paths } = await sent()
    const reply = await post(world, paths[0] ?? '', {
      answers: [
        { step: 'w:haus', choice: 'z', at: AT },
        { step: 'w:haus', choice: 'b', at: AT },
        { step: 'w:haus', choice: 'c', at: AT },
        { step: 'nope', choice: 'a', at: AT },
      ],
    })
    expect(json(reply)).toEqual({
      results: [
        { step: 'w:haus', status: 'refused', reason: 'unknown-choice' },
        { step: 'w:haus', status: 'saved', choice: 'b' },
        { step: 'w:haus', status: 'already', choice: 'b' },
        { step: 'nope', status: 'refused', reason: 'unknown-step' },
      ],
    })
    expect([...ncTable(world.records, 'content-answers').values()][0]).toMatchObject({
      steps: [{ step: 'w:haus', choice: 'b', correct: true }],
    })
  })

  it('keeps the time of an answer between the delivery and now', async () => {
    const { world, paths } = await sent()
    await post(world, paths[0] ?? '', {
      answers: [
        { step: 'w:haus', choice: 'a', at: 5 },
        { step: 'p:warten-auf', choice: 'a', at: AT + 99_999_999 },
      ],
    })
    expect(json(await callPlane(answersPlane(world), paths[0] ?? '', 'ann'))).toEqual({
      v: 1,
      answers: [
        { step: 'w:haus', choice: 'a', at: ASK_T0 },
        { step: 'p:warten-auf', choice: 'a', at: AT + 10_000 },
      ],
    })
  })

  it('two requests answering one step at once: one is saved, the other is told what stands', async () => {
    const { world, paths } = await sent()
    const plane = answersPlane(world, { ports: answersPorts(world, slowReads(world)) })
    const send = (choice: string) =>
      callPlane(plane, paths[0] ?? '', 'ann', {
        method: 'POST',
        body: JSON.stringify(one('w:haus', choice)),
      })
    const replies = await Promise.all([send('a'), send('b'), send('c')])
    const statuses = replies.map((reply) => Object(json(reply)).results[0].status).sort()
    expect(statuses).toEqual(['already', 'already', 'saved'])
    const choices = new Set(replies.map((reply) => Object(json(reply)).results[0].choice))
    expect(choices.size).toBe(1)
    expect([...ncTable(world.records, 'content-answers').values()][0]?.['steps']).toHaveLength(1)
  })

  it('every 404 names `unknown` or `expired`, on POST and on GET: an expired delivery, a content without an answer block, a bare reference', async () => {
    const { world, paths } = await sent()
    const plain = await sent({
      occurrenceKey: 'plain',
      content: {
        tree: { kind: 'text', bind: 'e.t' },
        data: { records: { e: { t: { t: 'text', v: 'Hello' } } }, collections: {} },
      },
    })
    const noAsk = await post(plain.world, plain.paths[0] ?? '', one('w:haus', 'a'))
    expect([noAsk.status, json(noAsk)]).toEqual([404, { reason: 'unknown' }])
    const bare = await post(world, '/dlv_nope/answers', one('w:haus', 'a'))
    expect([bare.status, json(bare)]).toEqual([404, { reason: 'unknown' }])
    world.clock.now = ASK_T0 + DELIVERY_INDEX_TTL_MS + 1
    const late = await post(world, paths[0] ?? '', one('w:haus', 'a'))
    expect([late.status, json(late)]).toEqual([404, { reason: 'expired' }])
    const lateRead = await callPlane(answersPlane(world), paths[0] ?? '', 'ann')
    expect([lateRead.status, json(lateRead)]).toEqual([404, { reason: 'expired' }])
    expect(ncTable(world.records, 'content-answers').size).toBe(0)
  })

  it('a body over 4 KB is 413, a body that is not one to ten answers is 400, and neither saves', async () => {
    const { world, paths } = await sent()
    const path = paths[0] ?? ''
    const big = await post(world, path, JSON.stringify({ answers: [], pad: 'x'.repeat(5_000) }))
    expect([big.status, json(big)]).toEqual([413, { reason: 'too-large' }])
    for (const body of [
      'not json',
      '{}',
      { answers: [] },
      { answers: Array.from({ length: 11 }, () => ({ step: 'w:haus', choice: 'a', at: AT })) },
      { answers: [{ step: 'w:haus', choice: 'a' }] },
      { answers: [{ step: 'w:haus', choice: 'a', at: AT }], more: 1 },
    ]) {
      const reply = await post(world, path, body)
      expect([reply.status, json(reply)]).toEqual([400, { reason: 'malformed' }])
    }
    expect(ncTable(world.records, 'content-answers').size).toBe(0)
  })

  it('the request past sixty in a minute is 429 with retry-after, saves nothing, and passes a minute later', async () => {
    const { world, paths } = await sent()
    const plane = answersPlane(world)
    const send = (choice: string) =>
      callPlane(plane, paths[0] ?? '', 'ann', {
        method: 'POST',
        body: JSON.stringify(one('p:warten-auf', choice)),
      })
    for (let i = 0; i < ANSWERS_RATE_MAX; i += 1) {
      expect((await send('zz')).status).toBe(200)
    }
    const over = await send('a')
    expect([over.status, json(over), over.retryAfter]).toEqual([
      429,
      { reason: 'rate-limited' },
      '60',
    ])
    expect(ncTable(world.records, 'content-answers').size).toBe(0)
    world.clock.now += 60_001
    expect(json(await send('a'))).toEqual({
      results: [{ step: 'p:warten-auf', status: 'saved', choice: 'a' }],
    })
  })

  it('no line of the log carries a word of the question or of a choice', async () => {
    const { world, paths } = await sent()
    await post(world, paths[0] ?? '', one('w:haus', 'b'))
    await post(world, paths[0] ?? '', one('w:haus', 'zz'))
    const text = JSON.stringify(world.logs)
    for (const word of ['das Haus', 'la casa', 'la strada', 'What does it mean']) {
      expect(text).not.toContain(word)
    }
    expect(world.logs.some((line) => line.message === 'answers saved')).toBe(true)
  })
})

describe('content/<dlv>/answers never answers 404 for a read that did not answer (planning#1504)', () => {
  const unavailable = [503, { reason: 'unavailable' }]

  it('a node whose answers store is not loaded is 503, on POST and on GET', async () => {
    const { world, paths } = await sent()
    const plane = answersPlane(world, { ports: null })
    const posted = await callPlane(plane, paths[0] ?? '', 'ann', {
      method: 'POST',
      body: JSON.stringify(one('w:haus', 'a')),
    })
    expect([posted.status, json(posted)]).toEqual(unavailable)
    const read = await callPlane(plane, paths[0] ?? '', 'ann')
    expect([read.status, json(read)]).toEqual(unavailable)
  })

  it('a failed read of the ledger, of the raised row or of the content is 503, and a failed write too', async () => {
    const { world, paths } = await sent()
    const real = answersPorts(world)
    const down = async (): Promise<never> => {
      throw new Error('the store did not answer')
    }
    const body = JSON.stringify(one('w:haus', 'a'))
    for (const broken of [
      { ...real, change: down },
      { ...real, raiseOf: down },
      { ...real, contentState: down },
      { ...real, readContent: down },
    ]) {
      const reply = await callPlane(answersPlane(world, { ports: broken }), paths[0] ?? '', 'ann', {
        method: 'POST',
        body,
      })
      expect([reply.status, json(reply)]).toEqual(unavailable)
    }
    const read = await callPlane(
      answersPlane(world, { ports: { ...real, read: down } }),
      paths[0] ?? '',
      'ann',
    )
    expect([read.status, json(read)]).toEqual(unavailable)
    expect(ncTable(world.records, 'content-answers').size).toBe(0)
    // The same request, once the store answers, is saved: the phone lost nothing by keeping it.
    expect(json(await post(world, paths[0] ?? '', one('w:haus', 'a')))).toEqual({
      results: [{ step: 'w:haus', status: 'saved', choice: 'a' }],
    })
  })

  it('an index not read yet after a restart answers 503 for a reference it does not know, and 404 only once it was read', async () => {
    const { world, paths } = await sent()
    let answered = false
    const store: DeliveryIndexStore = {
      load: async () => [],
      hasAnswered: () => answered,
      settled: async () => undefined,
      save: () => undefined,
      remove: () => undefined,
    }
    // The hub restarted and the read of its stored deliveries failed: the index is empty.
    const restarted = makeAskWorld(world.records, world.clock)
    const index = new NcDeliveryIndex(() => world.clock.now, store)
    const plane = answersPlane({ ...restarted, index, store: world.store, logs: world.logs })
    const call = () =>
      callPlane(plane, paths[0] ?? '', 'ann', {
        method: 'POST',
        body: JSON.stringify(one('w:haus', 'a')),
      })
    const early = await call()
    expect([early.status, json(early)]).toEqual(unavailable)
    const read = await callPlane(plane, paths[0] ?? '', 'ann')
    expect([read.status, json(read)]).toEqual(unavailable)
    answered = true
    const late = await call()
    expect([late.status, json(late)]).toEqual([404, { reason: 'unknown' }])
  })

  it('a reference the index does not know asks for the stored deliveries to be read again; one it knows never asks', async () => {
    const { world, paths } = await sent()
    let asked = 0
    const plane = answersPlane(world, {
      indexRead: async () => {
        asked += 1
        return false
      },
    })
    const foreign = new NcDeliveryIndex(() => world.clock.now).register({
      deliveryId: 'elsewhere',
      ownerUserId: 'ann',
      media: [],
    })
    const unknown = await callPlane(plane, `/${foreign}/answers`, 'ann')
    expect([unknown.status, json(unknown), asked]).toEqual([503, { reason: 'unavailable' }, 1])
    expect((await callPlane(plane, paths[0] ?? '', 'ann')).status).toBe(200)
    expect(asked).toBe(1)
  })
})
