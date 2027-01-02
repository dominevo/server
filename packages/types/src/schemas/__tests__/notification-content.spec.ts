import { describe, expect, it } from 'vitest'
import {
  judgeNotificationContent,
  NOTIFICATION_CONTENT_MAX_BYTES,
  NOTIFICATION_CONTENT_PAGED_MAX_ROWS,
  NOTIFICATION_CONTENT_SUMMARY_MAX,
  NotificationContentSchema,
  WIDGET_RENDERER_VERSION,
  WidgetNodeSchema,
} from '../../index.js'
import vectors from '../notification-content-paged-vectors.json'

const text = (bind: string): Record<string, unknown> => ({ kind: 'text', bind })
const data = {
  records: { event: { title: { t: 'text', v: 'Water the plants' } } },
  collections: {},
}
const column = (children: unknown[], extra: Record<string, unknown> = {}): unknown => ({
  kind: 'column',
  children,
  ...extra,
})
const reasonOf = (draft: unknown): string => {
  const verdict = judgeNotificationContent(draft)
  return verdict.ok ? 'ok' : verdict.reason
}

describe('the content of a notification (planning#1502)', () => {
  it('carries the line the opened notification shows, and asks no newer renderer for it', () => {
    const draft = { tree: column([text('event.title')]), data }
    const verdict = judgeNotificationContent({ ...draft, summary: 'German, 12 words' })
    expect(verdict).toMatchObject({
      ok: true,
      content: { summary: 'German, 12 words', minRenderer: 1 },
    })
    if (verdict.ok)
      expect(NotificationContentSchema.parse(JSON.parse(verdict.json))).toEqual(verdict.content)
    // no line, no key: the answer is byte for byte the one of before
    const plain = judgeNotificationContent(draft)
    expect(plain.ok && 'summary' in plain.content).toBe(false)
    for (const summary of ['', '   ', 'x'.repeat(NOTIFICATION_CONTENT_SUMMARY_MAX + 1), 7, null]) {
      expect(judgeNotificationContent({ ...draft, summary })).toEqual({
        ok: false,
        reason: 'bad-shape',
        detail: 'summary',
      })
    }
  })

  it('freezes a draft into the answer: v 1, minRenderer 1, the tree and the typed data', () => {
    const verdict = judgeNotificationContent({
      tree: column([
        text('event.title'),
        { kind: 'divider' },
        {
          kind: 'list',
          of: 'digest.items',
          limit: 6,
          divided: true,
          item: { kind: 'row', children: [text('$.title')], fillBind: '$.color', shape: 'circle' },
        },
      ]),
      data: {
        records: {
          event: {
            title: { t: 'text', v: 'Water the plants' },
            startsAt: { t: 'number', v: 1_797_000_000_000 },
            allDay: { t: 'flag', v: false },
            tone: { t: 'ink', v: 'muted' },
            color: { t: 'color', v: '#4ade80' },
            guests: { t: 'items', v: [{ name: { t: 'text', v: 'A' } }] },
          },
        },
        collections: { 'digest.items': [{ title: { t: 'text', v: 'One' } }] },
      },
    })
    if (!verdict.ok) throw new Error(`${verdict.reason} ${verdict.detail ?? ''}`)
    expect(verdict.content.v).toBe(1)
    expect(verdict.content.minRenderer).toBe(1)
    expect(JSON.parse(verdict.json)).toEqual(verdict.content)
    expect(NotificationContentSchema.safeParse(JSON.parse(verdict.json)).success).toBe(true)
  })

  it('the widget designs keep their own vocabulary: no divider, renderer version unchanged', () => {
    expect(WidgetNodeSchema.safeParse({ kind: 'divider' }).success).toBe(false)
    expect(WIDGET_RENDERER_VERSION).toBe(2)
  })

  it('refuses a node that taps', () => {
    const button = { kind: 'button', action: 'calendar.next', child: text('event.title') }
    expect(reasonOf({ tree: column([button]), data })).toBe('interactive-node')
    expect(reasonOf({ tree: column([{ kind: 'controls', bind: '$.c' }]), data })).toBe(
      'interactive-node',
    )
    expect(reasonOf({ tree: column([{ kind: 'image', bind: 'event.picture' }]), data })).toBe(
      'interactive-node',
    )
    expect(reasonOf({ tree: column([column([], { linkBind: 'event.url' })]), data })).toBe(
      'interactive-node',
    )
  })

  it('refuses a node that needs a live source, a live timer included', () => {
    for (const kind of ['value', 'gauge', 'sparkline', 'device-tile', 'timeline']) {
      expect(reasonOf({ tree: column([{ kind, bind: 'event.x' }]), data }), kind).toBe(
        'needs-source',
      )
    }
    // A text has no format in a content: the words arrive ready to show.
    expect(
      reasonOf({ tree: { kind: 'text', bind: 'event.title', format: 'relative' }, data }),
    ).toBe('bad-shape')
  })

  it('refuses a kind it does not know and a word a node does not have', () => {
    expect(reasonOf({ tree: column([{ kind: 'carousel' }]), data })).toBe('unsupported-node')
    expect(reasonOf({ tree: column([], { glow: true }), data })).toBe('bad-shape')
    expect(reasonOf({ tree: column([text('event.title')], { fill: 'accent' }), data })).toBe(
      'root-box',
    )
    expect(reasonOf({ tree: column([column([], { fill: 'accent' })]), data })).toBe('bad-shape')
  })

  it('refuses a card drawn by the root; the same words are fine below it', () => {
    for (const prop of [
      { fill: 'primary' },
      { outline: 'muted' },
      { shape: 'capsule' },
      { background: 'surface' },
      { fillBind: 'event.color' },
    ]) {
      expect(reasonOf({ tree: column([], prop), data }), JSON.stringify(prop)).toBe('root-box')
    }
    const inner = column([], { fill: 'primary', outline: 'muted', shape: 'capsule' })
    expect(reasonOf({ tree: column([inner]), data })).toBe('ok')
  })

  it('refuses a tree over the bounds', () => {
    let deep: unknown = text('event.title')
    for (let i = 0; i < 8; i += 1) deep = column([deep])
    expect(reasonOf({ tree: deep, data })).toBe('tree-too-large')
    const wide = column(Array.from({ length: 64 }, () => text('event.title')))
    expect(reasonOf({ tree: wide, data })).toBe('tree-too-large')
    const list = { kind: 'list', of: 'digest.items', limit: 17, item: text('$.title') }
    expect(reasonOf({ tree: column([list]), data })).toBe('tree-too-large')
  })

  it('refuses data that is not typed fields', () => {
    const tree = text('event.title')
    const withField = (field: unknown): unknown => ({
      tree,
      data: { records: { event: { title: field } }, collections: {} },
    })
    expect(reasonOf(withField({ t: 'command', v: 'open' }))).toBe('unknown-field-type')
    expect(reasonOf(withField({ t: 'items', v: [{ a: { t: 'controls', v: [] } }] }))).toBe(
      'unknown-field-type',
    )
    expect(reasonOf(withField('bare string'))).toBe('bad-field')
    expect(reasonOf(withField({ t: 'number', v: '3' }))).toBe('bad-field')
    expect(reasonOf(withField({ t: 'ink', v: 'accent' }))).toBe('bad-field')
    expect(reasonOf(withField({ t: 'color', v: 'red' }))).toBe('bad-field')
    expect(reasonOf({ tree, data: { records: {} } })).toBe('bad-shape')
    expect(reasonOf({ tree })).toBe('bad-shape')
  })

  it('refuses the reserved head `design`', () => {
    const tree = text('event.title')
    expect(reasonOf({ tree, data: { records: { design: {} }, collections: {} } })).toBe(
      'reserved-head',
    )
    expect(reasonOf({ tree, data: { records: {}, collections: { 'design.items': [] } } })).toBe(
      'reserved-head',
    )
  })

  it('refuses an answer over 64 KB and takes one just under', () => {
    const tree = text('event.title')
    const withNotes = (length: number): unknown => ({
      tree,
      data: {
        records: { event: { notes: { t: 'text', v: 'n'.repeat(length) } } },
        collections: {},
      },
    })
    expect(NOTIFICATION_CONTENT_MAX_BYTES).toBe(64 * 1024)
    expect(reasonOf(withNotes(NOTIFICATION_CONTENT_MAX_BYTES))).toBe('too-large')
    expect(reasonOf(withNotes(NOTIFICATION_CONTENT_MAX_BYTES - 1024))).toBe('ok')
    // Bytes, not characters: a two-byte letter counts twice.
    const wide = {
      tree,
      data: {
        records: { event: { notes: { t: 'text', v: 'é'.repeat(40_000) } } },
        collections: {},
      },
    }
    expect(reasonOf(wide)).toBe('too-large')
  })

  it('bounds an untrusted draft before it reads it: a huge one is refused on the budget, at once', () => {
    const huge = 'n'.repeat(52 * 1024 * 1024)
    const crowd: unknown[] = new Array(2_000_000).fill({ kind: 'spacer' })
    const deep = Array.from({ length: 200 }).reduce<unknown>(
      (inner) => column([inner]),
      text('a.b'),
    )
    const drafts: [string, unknown][] = [
      [
        'characters',
        {
          tree: text('event.title'),
          data: { records: { event: { notes: { t: 'text', v: huge } } }, collections: {} },
        },
      ],
      ['values', { tree: column(crowd), data }],
      [
        'values',
        { tree: text('event.title'), data: { records: {}, collections: { 'event.items': crowd } } },
      ],
      ['depth', { tree: deep, data }],
    ]
    for (const [word, draft] of drafts) {
      expect(judgeNotificationContent(draft)).toEqual({
        ok: false,
        reason: 'too-large',
        detail: `draft budget: ${word}`,
      })
    }
  })

  it('refuses a value that is not a plain object before it walks a key of it, and never throws', () => {
    const refused = { ok: false, reason: 'bad-shape', detail: 'not a plain object' }
    const exotic: unknown[] = [
      new Uint8Array(64 * 1024 * 1024),
      Buffer.alloc(1024),
      new ArrayBuffer(1024),
      new Map([['title', { t: 'text', v: 'x' }]]),
      new Date(0),
    ]
    for (const value of exotic) {
      expect(
        judgeNotificationContent({
          tree: text('event.title'),
          data: { records: { event: { notes: value } }, collections: {} },
        }),
      ).toEqual(refused)
      expect(judgeNotificationContent({ tree: value, data })).toEqual(refused)
      expect(judgeNotificationContent(value)).toEqual(refused)
    }
  })

  it('takes a draft that crossed a transport: parsed JSON and objects with no prototype', () => {
    const draft = {
      tree: text('event.title'),
      data: { records: { event: { title: { t: 'text', v: 'x' } } }, collections: {} },
    }
    expect(reasonOf(JSON.parse(JSON.stringify(draft)))).toBe('ok')
    const bare = (from: object): unknown => Object.assign(Object.create(null), from)
    const noProto = bare({
      tree: bare(draft.tree),
      data: bare({
        records: bare({ event: bare({ title: bare({ t: 'text', v: 'x' }) }) }),
        collections: bare({}),
      }),
    })
    expect(reasonOf(noProto)).toBe('ok')
  })

  it('refuses a key that names the prototype, wherever it sits, and never drops it', () => {
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      const inRecords = JSON.parse(
        `{"tree":{"kind":"text","bind":"event.title"},"data":{"records":{"event":{"${key}":{"t":"text","v":"x"}}},"collections":{}}}`,
      )
      const inTree = JSON.parse(
        `{"tree":{"kind":"text","bind":"event.title","${key}":{}},"data":{"records":{},"collections":{}}}`,
      )
      for (const draft of [inRecords, inTree]) {
        expect(judgeNotificationContent(draft)).toEqual({
          ok: false,
          reason: 'bad-shape',
          detail: `forbidden key ${key}`,
        })
      }
    }
  })
})

describe('a list that turns pages (planning#1550)', () => {
  const overflow = { kind: 'text', bind: '$.moreText' }
  const paged = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    kind: 'list',
    of: 'open.items',
    limit: 4,
    paged: true,
    item: { kind: 'row', children: [text('$.name')] },
    overflow,
    ...extra,
  })
  const rowsOf = (count: number): unknown => ({
    records: {},
    collections: {
      'open.items': Array.from({ length: count }, () => ({ name: { t: 'text', v: 'x' } })),
    },
  })
  const judge = (list: unknown, rows = 9): unknown =>
    judgeNotificationContent({ tree: column([list]), data: rowsOf(rows) })
  const refused = (word: string): unknown => ({
    ok: false,
    reason: 'bad-shape',
    detail: expect.stringContaining(`paged list ${word}`),
  })

  it('answers the frozen vector the phone copies, and asks no newer renderer for it', () => {
    const { tree, data: held } = vectors.content
    const verdict = judgeNotificationContent({ tree, data: held })
    if (!verdict.ok) throw new Error(`${verdict.reason} ${verdict.detail ?? ''}`)
    expect(verdict.content).toEqual(vectors.content)
    expect(verdict.content.minRenderer).toBe(1)
    // Without the pager the overflow mark takes the last slot of the first page.
    const { rows, limit, withPager, withoutPager } = vectors.expected
    expect(held.collections['open.items']).toHaveLength(rows)
    expect(withPager.pages.reduce((sum, page) => sum + page, 0)).toBe(rows)
    expect(withoutPager.rowsDrawn).toBe(limit - 1)
    expect(withoutPager.more).toBe(rows - (limit - 1))
  })

  it('takes several paged lists in one content', () => {
    const tree = column([paged(), paged({ axis: 'column', cols: 1 })])
    expect(reasonOf({ tree, data: rowsOf(9) })).toBe('ok')
  })

  it('refuses a horizontal list and one with columns', () => {
    expect(judge(paged({ axis: 'row' }))).toEqual(refused('on a horizontal axis'))
    expect(judge(paged({ cols: 2 }))).toEqual(refused('with columns'))
    // The same lists are fine without the word.
    expect(judge(paged({ axis: 'row', paged: undefined }))).toMatchObject({ ok: true })
    expect(judge(paged({ cols: 2, paged: undefined }))).toMatchObject({ ok: true })
  })

  it('refuses a paged list inside another list, however deep', () => {
    const outer = (item: unknown): unknown => ({ kind: 'list', of: 'a.b', limit: 2, item })
    expect(judge(outer(paged()))).toEqual(refused('inside a list'))
    expect(judge(outer(column([paged()])))).toEqual(refused('inside a list'))
    expect(judge(outer(column([paged({ paged: undefined })])))).toMatchObject({ ok: true })
  })

  it('refuses more rows than a page with no overflow, and takes a list that fits', () => {
    expect(judge(paged({ overflow: undefined }), 5)).toEqual(refused('without overflow'))
    expect(judge(paged({ overflow: undefined }), 4)).toMatchObject({ ok: true })
    // The rows of a record's `items` field are counted like a collection's.
    const items = Array.from({ length: 5 }, () => ({ name: { t: 'text', v: 'x' } }))
    expect(
      judgeNotificationContent({
        tree: column([paged({ overflow: undefined })]),
        data: { records: { open: { items: { t: 'items', v: items } } }, collections: {} },
      }),
    ).toEqual(refused('without overflow'))
  })

  it('refuses a condition on the root of its item: the pager counts drawn rows', () => {
    const item = { kind: 'row', children: [text('$.name')], showIf: '$.on' }
    expect(judge(paged({ item }))).toEqual(refused('with a conditional item'))
    expect(judge(paged({ item, paged: undefined }))).toMatchObject({ ok: true })
    const below = { kind: 'row', children: [{ kind: 'row', children: [], showIf: '$.on' }] }
    expect(judge(paged({ item: below }))).toMatchObject({ ok: true })
  })

  it('refuses more rows than the bound', () => {
    expect(judge(paged(), NOTIFICATION_CONTENT_PAGED_MAX_ROWS)).toMatchObject({ ok: true })
    expect(judge(paged(), NOTIFICATION_CONTENT_PAGED_MAX_ROWS + 1)).toEqual({
      ok: false,
      reason: 'too-large',
      detail: expect.stringContaining('paged list of 201 rows'),
    })
  })

  it('is not a word of the widget designs', () => {
    const parsed = WidgetNodeSchema.parse(paged())
    expect(parsed).not.toHaveProperty('paged')
  })
})
