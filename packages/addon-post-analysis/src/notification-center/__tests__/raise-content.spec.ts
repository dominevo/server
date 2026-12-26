/**
 * planning#1504: `raise` judges a content draft once, keeps the judged value on every row, and
 * the dispatcher freezes it like any other content.
 *
 * Disarm, one per gate:
 *  - drop `content` from the row input -> "is served by GET content/<dlv>" fails (the push names none);
 *  - skip the judge in `plan` -> "a draft the judge refuses" fails (the rows are queued);
 *  - drop the content bound of the limits -> "more than 4 MB waiting" fails.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { createContentHandler } from '../content-plane.js'
import { RAISE_PENDING_CONTENT_MAX_BYTES, RAISE_PENDING_RETRY_MS } from '../raise/limits.js'
import { raiseRuleId } from '../raise/raise-row.js'
import {
  ASK_ADDON,
  ASK_T0,
  type AskWorld,
  appTarget,
  askVectors,
  callPlane,
  closeAskServers,
  makeAskWorld,
  raiseInput,
  stamped,
} from './support/ask-world.js'

afterEach(closeAskServers)

function contentPlane(world: AskWorld) {
  return createContentHandler({
    index: world.index,
    content: () => ({
      get: (id) => world.store.getContent(id),
      read: (row) => world.store.readContent(row),
    }),
    mayAccess: async () => true,
    logger: makeSilentLogger(),
  })
}

/** A draft of about `bytes` bytes the judge accepts: one long text value. */
function heavyDraft(bytes: number): unknown {
  return {
    tree: { kind: 'text', bind: 'event.title' },
    data: { records: { event: { title: { t: 'text', v: 'x'.repeat(bytes) } } }, collections: {} },
  }
}

describe('a content draft on raise (planning#1504)', () => {
  it('a raise with an answer block, once sent, is served by GET content/<dlv> exactly as the contract example', async () => {
    const world = makeAskWorld()
    const [deliveryId] = await world.raiseAndSend({
      recipients: [{ kind: 'target', targetId: 'phone-ann' }],
    })
    expect(deliveryId).toBeDefined()
    expect(world.sends).toHaveLength(1)
    const path = world.sends[0]?.notification.content
    expect(path).toBe(`content/${world.index.refOf(deliveryId ?? '')}`)
    const reply = await callPlane(
      contentPlane(world),
      `/${(path ?? '').slice('content/'.length)}`,
      'ann',
    )
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.text)).toEqual(askVectors()['content'])
    expect(JSON.parse(reply.text).minRenderer).toBe(2)
  })

  it('a draft the judge refuses is content-refused with the reason and the path, and no row is written', async () => {
    const world = makeAskWorld()
    const draft = askVectors()['draft']
    const broken = { ...Object(draft), ask: { kind: 'pick-one', steps: [] } }
    const answer = await world.provider.raise(
      stamped(
        raiseInput({
          occurrenceKey: 'practice:1',
          recipients: [
            { kind: 'user', userId: 'ann' },
            { kind: 'user', userId: 'bob' },
          ],
          title: 'Time to practise',
          body: 'das Haus',
          content: broken,
        }),
        ASK_ADDON,
      ),
    )
    expect(answer.results).toHaveLength(2)
    for (const result of answer.results) {
      expect(result).toMatchObject({
        status: 'refused',
        reason: 'content-refused',
        contentRefusal: { reason: 'bad-ask', detail: expect.stringContaining('ask.steps') },
      })
    }
    expect(world.outbox.raisedPendingCount(raiseRuleId(ASK_ADDON))).toBe(0)
    await world.outbox.drainOnce()
    await world.outbox.idle()
    expect(world.sends).toEqual([])
  })

  it('a prompt that is blank once trimmed is refused at the raise, by its path, and no row is written', async () => {
    const world = makeAskWorld()
    const draft = Object(askVectors()['draft'])
    const [first, ...rest] = draft.ask.steps
    const blank = { ...draft, ask: { ...draft.ask, steps: [{ ...first, prompt: '   ' }, ...rest] } }
    const answer = await world.provider.raise(
      stamped(
        raiseInput({
          occurrenceKey: 'practice:1',
          recipients: [{ kind: 'user', userId: 'ann' }],
          title: 'Time to practise',
          body: 'das Haus',
          content: blank,
        }),
        ASK_ADDON,
      ),
    )
    expect(answer.results[0]).toMatchObject({
      status: 'refused',
      reason: 'content-refused',
      contentRefusal: { reason: 'bad-ask', detail: 'ask.steps.0.prompt' },
    })
    expect(world.outbox.raisedPendingCount(raiseRuleId(ASK_ADDON))).toBe(0)
  })

  it('raising the key again with another content is a duplicate: the first content is the one served', async () => {
    const world = makeAskWorld()
    const recipients = [{ kind: 'target', targetId: 'phone-ann' }]
    const first = await world.provider.raise(
      stamped(
        raiseInput({
          occurrenceKey: 'k',
          recipients,
          title: 't',
          body: 'b',
          content: askVectors()['draft'],
        }),
        ASK_ADDON,
      ),
    )
    const second = await world.provider.raise(
      stamped(
        raiseInput({
          occurrenceKey: 'k',
          recipients,
          title: 't',
          body: 'b',
          content: heavyDraft(10),
        }),
        ASK_ADDON,
      ),
    )
    expect(first.results[0]?.status).toBe('queued')
    expect(second.results[0]?.status).toBe('duplicate')
    await world.outbox.drainOnce()
    await world.outbox.idle()
    expect(world.sends).toHaveLength(1)
    const path = world.sends[0]?.notification.content ?? ''
    const reply = await callPlane(contentPlane(world), `/${path.slice('content/'.length)}`, 'ann')
    expect(JSON.parse(reply.text)).toEqual(askVectors()['content'])
  })

  it('more than 4 MB of content waiting for one addon is rate-limited, and a raise without content still passes', async () => {
    const world = makeAskWorld()
    const each = 60_000
    const fit = Math.floor(RAISE_PENDING_CONTENT_MAX_BYTES / each)
    world.targets = Array.from({ length: fit + 3 }, (_, i) => appTarget(`t-${i}`, `user-${i}`))
    const statuses: string[] = []
    const retries: Array<number | undefined> = []
    // Held rows: the two ten-minute windows do not judge them, so only the content bound can refuse.
    for (const target of world.targets) {
      const answer = await world.provider.raise(
        stamped(
          raiseInput({
            occurrenceKey: `held:${target.id}`,
            recipients: [{ kind: 'target', targetId: target.id }],
            title: 't',
            body: 'b',
            notBefore: ASK_T0 + 3_600_000,
            content: heavyDraft(each),
          }),
          ASK_ADDON,
        ),
      )
      const result = answer.results[0]
      statuses.push(result?.status === 'refused' ? result.reason : (result?.status ?? 'none'))
      retries.push(result?.status === 'refused' ? result.retryAfterMs : undefined)
    }
    const queued = statuses.filter((status) => status === 'queued').length
    expect(queued).toBeGreaterThan(fit - 3)
    expect(queued).toBeLessThanOrEqual(fit)
    expect(statuses.slice(queued)).toEqual(world.targets.slice(queued).map(() => 'rate-limited'))
    expect(retries[retries.length - 1]).toBe(RAISE_PENDING_RETRY_MS)
    expect(world.outbox.raisedPendingContentBytes(raiseRuleId(ASK_ADDON))).toBeLessThanOrEqual(
      RAISE_PENDING_CONTENT_MAX_BYTES,
    )
    const plain = await world.provider.raise(
      stamped(
        raiseInput({
          occurrenceKey: 'plain',
          recipients: [{ kind: 'target', targetId: 't-0' }],
          title: 't',
          body: 'b',
          notBefore: ASK_T0 + 3_600_000,
        }),
        ASK_ADDON,
      ),
    )
    expect(plain.results[0]?.status).toBe('queued')
  })
})

describe('blocks on raise (planning#1607)', () => {
  const BLOCKS = [
    { kind: 'list', sections: [{ title: 'Low', count: 1, rows: [{ title: 'A', value: '9%' }] }] },
  ]
  const raise = (world: AskWorld, extra: Record<string, unknown>) =>
    world.provider.raise(
      stamped(
        raiseInput({
          occurrenceKey: 'blocks:1',
          recipients: [{ kind: 'target', targetId: 'phone-ann' }],
          title: 'Batteries',
          ...extra,
        }),
        ASK_ADDON,
      ),
    )
  const sendOf = async (world: AskWorld) => {
    await world.outbox.drainOnce()
    await world.outbox.idle()
    return world.sends[0]?.notification
  }

  it('are drawn by the hub and served as the content of the delivery', async () => {
    const world = makeAskWorld()
    expect((await raise(world, { body: 'One is low', blocks: BLOCKS })).results[0]?.status).toBe(
      'queued',
    )
    const sent = await sendOf(world)
    expect(sent?.body).toBe('One is low')
    const reply = await callPlane(
      contentPlane(world),
      `/${(sent?.content ?? '').slice('content/'.length)}`,
      'ann',
    )
    expect(JSON.parse(reply.text).data.collections['b0.items']).toMatchObject([
      { title: { v: 'Low' }, name: { v: 'A' }, note: { v: '9%' } },
    ])
  })

  const LONG = [
    {
      kind: 'list',
      sections: [
        {
          rows: Array.from({ length: 5 }, (_, i) => ({ title: `Lamp ${i + 1}`, value: '9%' })),
        },
      ],
    },
  ]
  const CLOSED = { title: 'Batteries · 5', body: 'Lamp 1 9%\nLamp 2 9%\nLamp 3 9%\nplus 2' }

  it('say their first rows on a closed phone when the hub words the body', async () => {
    const world = makeAskWorld()
    await raise(world, { body: '', blocks: LONG })
    const sent = await sendOf(world)
    expect(sent?.closed).toEqual(CLOSED)
    // The whole text still travels, for whoever draws nothing.
    expect(sent?.body.split('\n')).toHaveLength(5)
  })

  it('travel to the notifier, which says them its own way when nobody wrote a body (planning#1614)', async () => {
    const said = makeAskWorld()
    await raise(said, { body: '', blocks: LONG })
    const carried = { blocks: LONG, left: 0, more: 'and {{count}} more' }
    expect((await sendOf(said))?.blocks).toEqual({ ...carried, body: 'said' })
    const own = makeAskWorld()
    await raise(own, { body: 'Buy five batteries', blocks: LONG })
    expect(await sendOf(own)).toMatchObject({
      body: 'Buy five batteries',
      blocks: { ...carried, body: 'own' },
    })
  })

  it('weigh on the allowance of the addon while they wait', async () => {
    const world = makeAskWorld()
    await raise(world, { body: '', blocks: LONG })
    const entry = JSON.stringify({
      blocks: LONG,
      left: 0,
      more: 'and {{count}} more',
      body: 'said',
    })
    expect(world.outbox.raisedPendingContentBytes(raiseRuleId(ASK_ADDON))).toBeGreaterThan(
      entry.length + 100,
    )
  })

  it('leave a body the addon wrote alone, unless it says it is the list again', async () => {
    const own = makeAskWorld()
    await raise(own, { body: 'Buy five batteries', blocks: LONG })
    expect(await sendOf(own)).not.toHaveProperty('closed')
    const again = makeAskWorld()
    await raise(again, { body: 'Lamp 1 to 5', blocks: LONG, bodyRepeatsContent: true })
    expect(await sendOf(again)).toMatchObject({ body: 'Lamp 1 to 5', closed: CLOSED })
  })

  it('keep the body when a row is cut, whatever the addon says of it', async () => {
    const world = makeAskWorld()
    const title = 'The lamp at the end of the long corridor of the upper floor '.repeat(5).trim()
    const blocks = [{ kind: 'list' as const, sections: [{ rows: [{ title }] }] }]
    await raise(world, { body: title, blocks, bodyRepeatsContent: true })
    const sent = await sendOf(world)
    expect(sent?.content).toBeDefined()
    expect(sent?.body).toBe(title)
    expect(sent).not.toHaveProperty('closed')
  })

  it('a drawing of the addon’s own says its body closed only when the body repeats it', async () => {
    const content = askVectors()['draft']
    const own = makeAskWorld()
    await raise(own, { body: 'Time to practise', content })
    expect(await sendOf(own)).not.toHaveProperty('closed')
    const again = makeAskWorld()
    await raise(again, { body: 'das Haus', content, bodyRepeatsContent: true })
    expect(await sendOf(again)).toMatchObject({
      body: 'das Haus',
      closed: { title: 'Batteries', body: 'das Haus' },
    })
  })

  it('are figures and steps too, drawn by the same field', async () => {
    const world = makeAskWorld()
    const blocks = [
      { kind: 'figures', figures: [{ value: '5', label: 'people' }] },
      { kind: 'steps', steps: [{ time: '06:42', text: 'Person' }], more: 3 },
    ]
    await raise(world, { body: '', blocks })
    const sent = await sendOf(world)
    expect(sent?.body).toMatch(/^\u2022 people: 5\n\n\u2022 06:42 Person\n.*3/)
    expect(sent).toHaveProperty('content')
  })

  it('are said as text when the raise wrote no body, in the entry of the hub language too', async () => {
    const plain = makeAskWorld()
    await raise(plain, { body: '', blocks: BLOCKS })
    expect((await sendOf(plain))?.body).toBe('Low (1)\n• A · 9%')
    const translated = makeAskWorld()
    await raise(translated, {
      body: 'x',
      translations: { en: { title: 'T', body: ' ' }, it: { title: 'T', body: ' ' } },
      blocks: BLOCKS,
    })
    expect((await sendOf(translated))?.body).toBe('Low (1)\n• A · 9%')
  })

  it.each([
    ['a kind this hub does not draw', [{ kind: 'chart' }], 'unknown-block', 'blocks.0.kind'],
    ['a row with no title', [{ kind: 'list', sections: [{ rows: [{}] }] }], 'bad-shape', 'title'],
  ])('%s refuses the raise by name, and nothing is stored', async (_, blocks, reason, detail) => {
    const world = makeAskWorld()
    expect((await raise(world, { body: 'b', blocks })).results).toMatchObject([
      {
        status: 'refused',
        reason: 'content-refused',
        contentRefusal: { reason, detail: expect.stringContaining(detail) },
      },
    ])
    expect(world.outbox.raisedPendingCount(raiseRuleId(ASK_ADDON))).toBe(0)
  })

  it('and a content together are refused by name', async () => {
    const world = makeAskWorld()
    const both = { body: 'b', blocks: BLOCKS, content: askVectors()['draft'] }
    expect((await raise(world, both)).results).toMatchObject([
      { status: 'refused', reason: 'content-and-blocks' },
    ])
    const elsewhere = { ...both, blocks: undefined }
    const translations = { xx: { title: 'T', body: 'b', blocks: BLOCKS } }
    expect((await raise(world, { ...elsewhere, translations })).results).toMatchObject([
      { status: 'refused', reason: 'content-and-blocks' },
    ])
    expect(world.outbox.raisedPendingCount(raiseRuleId(ASK_ADDON))).toBe(0)
  })

  it('are the ones of the hub language when the raise translates them', async () => {
    const world = makeAskWorld()
    const saying = (title: string) => [{ kind: 'list', sections: [{ rows: [{ title }] }] }]
    await world.raiseAndSend({
      content: undefined,
      body: '',
      blocks: saying('Another'),
      translations: {
        it: { title: 'T', body: '', blocks: saying('Italiano') },
        en: { title: 'T', body: '', blocks: saying('English') },
      },
    })
    const sent = world.sends[0]?.notification
    expect(sent?.body).toContain('English')
    const reply = await callPlane(
      contentPlane(world),
      `/${(sent?.content ?? '').slice('content/'.length)}`,
      'ann',
    )
    expect(reply.text).toContain('English')
    expect(reply.text).not.toContain('Another')
  })
})
