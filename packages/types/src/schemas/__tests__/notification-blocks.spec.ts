import { describe, expect, it } from 'vitest'
import {
  fitNotificationList,
  judgeNotificationBlocks,
  NOTIFICATION_LIST_MAX_ROWS,
  NOTIFICATION_CONTENT_MAX_BYTES,
  WIDGET_MAX_NODES,
  NOTIFICATION_CONTENT_PAGED_MAX_ROWS,
  blocksTextStyle,
  carriedBlocks,
  NOTIFICATION_BLOCKS_CARRIED_MAX,
  NOTIFICATION_LIST_MAX_SENT_TEXT,
  NOTIFICATION_MAX_BLOCKS,
  type NotificationBlock,
  type NotificationContent,
  type NotificationContentNode,
  type NotificationListBlock,
  type NotificationListRow,
  type NotificationListSection,
  notificationBlocksText,
  PLAIN_MORE,
  writeNotificationBlocks,
} from '../../index.js'

const rows = (count: number, extra: Partial<NotificationListRow> = {}): NotificationListRow[] =>
  Array.from({ length: count }, (_, i) => ({ title: `Row ${i + 1}`, ...extra }))

/** One `list` block. */
const asBlock = (list: unknown): unknown =>
  typeof list === 'object' && list !== null ? { kind: 'list', ...list } : list

function drawnAll(blocks: unknown): NotificationContent {
  const verdict = judgeNotificationBlocks(blocks)
  if (!verdict.ok) throw new Error(`${verdict.reason} ${verdict.detail ?? ''}`)
  return verdict.content
}

const drawn = (list: unknown): NotificationContent => drawnAll([asBlock(list)])

const refusalOfAll = (blocks: unknown): string => {
  const verdict = judgeNotificationBlocks(blocks)
  return verdict.ok ? 'ok' : `${verdict.reason} ${verdict.detail ?? ''}`
}

const refusal = (list: unknown): string => refusalOfAll([asBlock(list)])

const itemsOf = (content: NotificationContent) => content.data.collections['b0.items'] ?? []

function nodesOf(node: NotificationContentNode): NotificationContentNode[] {
  if (node.kind === 'list') return [node, ...nodesOf(node.item)]
  return [node, ...('children' in node ? node.children.flatMap(nodesOf) : [])]
}

/** What the released interpreter shows of a page: its rule for `showIf`, on the item's fields. */
function pageOf(content: NotificationContent, page: number): string[] {
  const list = nodesOf(content.tree).find((node) => node.kind === 'list')
  if (list?.kind !== 'list') return []
  return itemsOf(content)
    .slice(page * list.limit, (page + 1) * list.limit)
    .flatMap((item) => {
      const show = (node: NotificationContentNode): string[] => {
        const gate = 'showIf' in node ? node.showIf : undefined
        if (gate !== undefined && item[gate.slice(2)]?.v !== true) return []
        if (node.kind === 'divider') return ['--']
        if (node.kind === 'text') return [String(item[(node.bind ?? '').slice(2)]?.v)]
        if (node.kind === 'row') return [node.children.flatMap(show).filter(Boolean).join(' | ')]
        return 'children' in node ? node.children.flatMap(show) : []
      }
      return show(list.item)
    })
}

describe('a list drawn as one paged list (planning#1607)', () => {
  const content = drawn({
    sections: [
      { title: 'Monday', count: 1, rows: [{ title: 'A', value: '06:00' }] },
      { title: 'Tuesday', count: 8, rows: rows(8, { tone: 'info' }) },
    ],
  })

  it('draws a heading above the first row of its section, with a line under it', () => {
    expect(pageOf(content, 0).slice(0, 6)).toEqual([
      'Monday | 1',
      '--',
      'A | 06:00',
      'Tuesday | 8',
      '--',
      'Row 1',
    ])
  })

  it('repeats the heading of a section that goes on on the next page', () => {
    expect(pageOf(content, 1)).toEqual(['Tuesday | 8', '--', 'Row 6', '--', 'Row 7', '--', 'Row 8'])
  })

  it('has one item per row, so the pager counts rows and never headings', () => {
    expect(itemsOf(content)).toHaveLength(9)
    expect(nodesOf(content.tree).filter((node) => node.kind === 'list')).toMatchObject([
      { limit: 6, paged: true, overflow: { bind: '$.moreText' } },
    ])
  })

  it('needs no renderer newer than the released one', () => {
    expect(content.minRenderer).toBe(1)
  })

  it('has no line above a page that opens without a heading', () => {
    expect(pageOf(drawn({ sections: [{ rows: rows(7) }] }), 0).slice(0, 3)).toEqual([
      'Row 1',
      '--',
      'Row 2',
    ])
    expect(pageOf(drawn({ sections: [{ rows: rows(7) }] }), 1)).toEqual(['Row 7'])
  })

  it('leaves room above a section that does not open its page, and only there', () => {
    expect(itemsOf(content).map((item) => item['apart']?.v === true)).toEqual([
      false,
      true,
      ...Array<boolean>(7).fill(false),
    ])
  })

  it('marks a row with its colour before its tone, and leaves a row with neither unmarked', () => {
    const [both, tone, none] = itemsOf(
      drawn({
        sections: [
          {
            rows: [
              { title: 'A', color: '#112233', tone: 'danger' },
              { title: 'B', tone: 'danger' },
              { title: 'C' },
            ],
          },
        ],
      }),
    )
    expect(both?.['dot']).toEqual({ t: 'color', v: '#112233' })
    expect(tone).toMatchObject({ dot: { t: 'ink', v: 'danger' }, marked: { v: true } })
    expect(none?.['marked']).toBeUndefined()
  })

  it('draws a second line only for the row that has one', () => {
    const mixed = drawn({ sections: [{ rows: [{ title: 'A', detail: 'Lock' }, { title: 'B' }] }] })
    expect(pageOf(mixed, 0)).toEqual(['A | Lock', '--', 'B'])
  })

  it('inks the value only when it is asked to', () => {
    const [low, plain] = itemsOf(
      drawn({
        sections: [
          {
            rows: [
              { title: 'A', value: '1%', valueTone: 'danger' },
              { title: 'B', value: '9%' },
            ],
          },
        ],
      }),
    )
    expect(low?.['noteInk']).toEqual({ t: 'ink', v: 'danger' })
    expect(plain?.['noteInk']).toBeUndefined()
  })
})

describe('a list of any length', () => {
  const more = (left: number): string => `and ${left} more`
  const judge = (blocks: unknown) => {
    const verdict = judgeNotificationBlocks(blocks, more)
    if (!verdict.ok) throw new Error(`${verdict.reason} ${verdict.detail ?? ''}`)
    return verdict
  }
  const listOf = (count: number, extra: Partial<NotificationListRow> = {}) => [
    { kind: 'list', sections: [{ title: 'All', count, rows: rows(count, extra) }] },
  ]
  const limitOf = (content: NotificationContent): number =>
    nodesOf(content.tree).flatMap((node) => (node.kind === 'list' ? [node.limit] : []))[0] ?? 6
  const lastPage = (content: NotificationContent): string[] =>
    pageOf(content, Math.ceil(itemsOf(content).length / limitOf(content)) - 1)

  it.each([
    [1, 1, undefined],
    [6, 6, undefined],
    [7, 7, undefined],
    [NOTIFICATION_CONTENT_PAGED_MAX_ROWS, 200, undefined],
    [NOTIFICATION_CONTENT_PAGED_MAX_ROWS + 1, 200, 'and 1 more'],
    [1000, 200, 'and 800 more'],
  ])('of %i rows draws %i and closes with %s', (count, drawnRows, closing) => {
    const { content } = judge(listOf(count))
    expect(itemsOf(content)).toHaveLength(drawnRows)
    expect(pageOf(content, 0)[0]).toBe(`All | ${count}`)
    const last = lastPage(content)
    expect(last.at(-1)).toBe(closing ?? `Row ${count}`)
    expect(last).toContain(`Row ${drawnRows}`)
    // Said once, at the very end.
    expect(itemsOf(content).filter((item) => item['closing'] !== undefined)).toHaveLength(
      closing === undefined ? 0 : 1,
    )
  })

  it('of no row is refused, as nothing to draw', () => {
    expect(refusalOfAll(listOf(0))).toMatch(/^bad-shape blocks\.0/)
  })

  it('leaves out rows when the texts fill the content before the rows do, and counts them', () => {
    const { content, json } = judge(
      listOf(200, { title: '\u754c'.repeat(300), detail: '\u754c'.repeat(300) }),
    )
    const kept = itemsOf(content).length
    expect(kept).toBeGreaterThan(30)
    expect(kept).toBeLessThan(200)
    expect(lastPage(content).at(-1)).toBe(`and ${200 - kept} more`)
    const bytes = Buffer.byteLength(json)
    expect(bytes).toBeLessThanOrEqual(NOTIFICATION_CONTENT_MAX_BYTES)
    // One more row would not have fitted: nothing is left out for no reason.
    expect(bytes + bytes / kept).toBeGreaterThan(NOTIFICATION_CONTENT_MAX_BYTES)
  })

  it('keeps a short list whole beside a long one, and each closes for itself', () => {
    const { content } = judge([...listOf(3), ...listOf(500)])
    expect(content.data.collections['b0.items']).toHaveLength(3)
    const long = content.data.collections['b1.items'] ?? []
    expect(long.at(-1)?.['rest']).toEqual({ t: 'text', v: `and ${500 - long.length} more` })
    expect(content.data.collections['b0.items']?.at(-1)?.['rest']).toBeUndefined()
  })

  it('counts the rows of the sections it never reached', () => {
    const { content } = judge([
      {
        kind: 'list',
        sections: [
          { title: 'A', count: 190, rows: rows(190) },
          { title: 'B', count: 30, rows: rows(30) },
          { title: 'C', count: 5, rows: rows(5) },
        ],
      },
    ])
    expect(lastPage(content)[0]).toBe('B | 30')
    expect(lastPage(content).at(-1)).toBe('and 25 more')
  })

  it('needs no renderer newer than the released one to close', () => {
    expect(judge(listOf(1000)).content.minRenderer).toBe(1)
  })

  it('is said as text with the same closing line, within the bound', () => {
    const { blocks } = judge(listOf(1000))
    const text = notificationBlocksText(blocks, 300, 'and {{count}} more')
    const said = text.split('\n').filter((line) => line.startsWith('\u2022')).length
    expect(text.split('\n')[0]).toBe('All (1000)')
    expect(text.split('\n').at(-1)).toBe(`and ${1000 - said} more`)
    expect(text.length).toBeLessThanOrEqual(300)
  })
})

describe('the height of a notification', () => {
  const limitsOf = (blocks: unknown): unknown =>
    nodesOf(drawnAll(blocks).tree).flatMap((node) => (node.kind === 'list' ? [node.limit] : []))
  const list = (sections: unknown): unknown => ({ kind: 'list', sections })
  /** Sections of one row each: every row under a heading of its own. */
  const alone = (count: number, detail?: string): unknown =>
    list(
      rows(count, detail === undefined ? {} : { detail }).map((row) => ({
        title: 'S',
        rows: [row],
      })),
    )

  it('puts six rows on a page when they leave room for the pager', () => {
    expect(limitsOf([alone(12)])).toEqual([6])
    expect(limitsOf([list([{ title: 'All', rows: rows(9, { detail: 'Lock' }) }])])).toEqual([6])
  })

  it('puts fewer when six are too tall for the phone to keep the pager', () => {
    expect(limitsOf([alone(12, 'Lock')])).toEqual([5])
  })

  it('turns pages sooner when a list with no pager would be clipped', () => {
    expect(limitsOf([alone(5, 'Lock')])).toEqual([4])
  })

  it('draws two lists in one message, each with pages of its own', () => {
    const two = [list([{ title: 'A', rows: rows(9) }]), list([{ title: 'B', rows: rows(9) }])]
    expect(limitsOf(two)).toEqual([5, 5])
    expect(Object.keys(drawnAll(two).data.collections)).toEqual(['b0.items', 'b1.items'])
    expect(limitsOf([alone(9, 'Lock'), alone(9, 'Lock')])).toEqual([2, 2])
  })

  it('goes down to one row a page before a block loses its pages', () => {
    expect(limitsOf([alone(9, 'x'), alone(9, 'x'), alone(9, 'x')])).toEqual([1, 1, 1])
    expect(limitsOf([alone(9, 'x'), alone(9, 'x'), alone(300, 'x')])).toEqual([1, 1, 1])
  })

  /** What is left out of a block, by its own closing row. */
  const leftOf = (content: NotificationContent, at: number): string | undefined => {
    const field = content.data.collections[`b${at}.items`]?.at(-1)?.['rest']
    return field?.t === 'text' ? field.v : undefined
  }

  it('never refuses blocks for their length: the last ones are cut, each with its remainder', () => {
    const content = drawnAll(Array(NOTIFICATION_MAX_BLOCKS).fill(alone(300, 'x')))
    const kept = [0, 1, 2, 3].map((at) => content.data.collections[`b${at}.items`]?.length ?? 0)
    expect(kept.at(-1)).toBeLessThanOrEqual(6)
    for (const [at, count] of kept.entries()) {
      expect(count).toBeGreaterThan(0)
      expect(leftOf(content, at)).toBe(count === 300 ? undefined : `+${300 - count}`)
    }
  })

  it('draws four blocks of one small row whole', () => {
    const tiny = list([
      { title: 'S', rows: [{ title: 'A', detail: 'B', value: '1', tone: 'info' }] },
    ])
    const content = drawnAll(Array(NOTIFICATION_MAX_BLOCKS).fill(tiny))
    expect(Object.values(content.data.collections).map((items) => items.length)).toEqual([
      1, 1, 1, 1,
    ])
    expect([0, 1, 2, 3].map((at) => leftOf(content, at))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })

  it('draws every mix of blocks, within what the released renderer takes', () => {
    const mixed = (count: number): unknown =>
      list([
        { title: 'One', count, rows: rows(Math.ceil(count / 2), { detail: 'D', tone: 'danger' }) },
        ...(count > 1
          ? [{ title: 'Two', rows: rows(Math.floor(count / 2), { value: '1', valueTone: 'info' }) }]
          : []),
      ])
    const kinds = [
      { size: 1, block: mixed(1) },
      { size: 5, block: mixed(5) },
      { size: 9, block: alone(9) },
      { size: 400, block: mixed(400) },
      { size: 400, block: alone(400, 'x') },
    ]
    const sets = kinds.flatMap((a) => [
      [a],
      ...kinds.flatMap((b) => [
        [a, b],
        [a, b, b, a],
      ]),
    ])
    for (const set of sets) {
      const content = drawnAll(set.map(({ block }) => block))
      expect(nodesOf(content.tree).length).toBeLessThanOrEqual(WIDGET_MAX_NODES)
      for (const [at, { size }] of set.entries()) {
        const kept = content.data.collections[`b${at}.items`]?.length ?? 0
        expect(kept).toBeGreaterThan(0)
        expect(leftOf(content, at)).toBe(kept === size ? undefined : `+${size - kept}`)
      }
    }
  })
})

describe('blocks the judge refuses', () => {
  const list = { kind: 'list', sections: [{ rows: rows(1) }] }

  it('a kind this hub does not draw, by name, wherever it is', () => {
    expect(refusalOfAll([list, { kind: 'chart', secret: 1 }])).toBe('unknown-block blocks.1.kind')
    expect(refusalOfAll([{ kind: 'toString' }])).toBe('unknown-block blocks.0.kind')
  })

  it.each([
    ['not an array', list],
    ['none', []],
    ['more than a notification holds', Array(NOTIFICATION_MAX_BLOCKS + 1).fill(list)],
    ['one with no kind', [{ sections: list.sections }]],
  ])('%s', (_, blocks) => {
    expect(refusalOfAll(blocks)).toMatch(/^bad-shape blocks/)
  })
})

describe('a list the judge refuses', () => {
  it.each([
    ['nothing', undefined],
    ['no section', { sections: [] }],
    ['no row', { sections: [{ title: 'A', rows: [] }] }],
    ['a word it does not have', { sections: [{ rows: [{ title: 'A', kind: 'battery' }] }] }],
    ['a blank title', { sections: [{ rows: [{ title: '  ' }] }] }],
    ['a colour that is not #rrggbb', { sections: [{ rows: [{ title: 'A', color: 'red' }] }] }],
    [
      'a long title',
      { sections: [{ rows: [{ title: 'x'.repeat(NOTIFICATION_LIST_MAX_SENT_TEXT + 1) }] }] },
    ],
    [
      'too many rows over its sections',
      { sections: [{ rows: rows(NOTIFICATION_LIST_MAX_ROWS) }, { rows: rows(1) }] },
    ],
  ])('%s', (_, list) => {
    expect(refusal(list)).toMatch(/^bad-shape blocks\.0/)
  })

  it('bounds it before it is read whole, and never repeats a value', () => {
    expect(refusal({ sections: Array<string>(70_000).fill('secret') })).toBe(
      'too-large draft budget: values',
    )
    expect(refusal({ sections: [{ rows: [{ title: 1, note: 'secret' }] }] })).not.toContain(
      'secret',
    )
  })
})

describe('a list brought within the bounds', () => {
  it('keeps every row, the count and the whole of a long text, drops what says nothing', () => {
    const fit = fitNotificationList({
      kind: 'list',
      sections: [
        { title: 'Empty', count: 0, rows: [] },
        {
          title: 'Many',
          count: 151,
          rows: [{ title: ' ' }, { title: 'y'.repeat(300), detail: '' }, ...rows(150)],
        },
        { title: ' ', rows: rows(1) },
      ],
    })
    expect(
      fit?.sections.map((section) => [section.title, section.count, section.rows.length]),
    ).toEqual([
      ['Many', 151, 151],
      [undefined, undefined, 1],
    ])
    // Whether it is all shown is the judge's to say: a cut made here would be hidden from it.
    expect(fit?.sections[0]?.rows[0]).toEqual({ title: 'y'.repeat(300) })
    const past = fitNotificationList({
      kind: 'list',
      sections: [{ rows: [{ title: 'y'.repeat(NOTIFICATION_LIST_MAX_SENT_TEXT + 9) }] }],
    })
    expect(past?.sections[0]?.rows[0]?.title).toHaveLength(NOTIFICATION_LIST_MAX_SENT_TEXT)
    expect(refusalOfAll([past])).toBe('ok')
    expect(refusalOfAll([fit])).toBe('ok')
  })

  it('answers undefined when no row is left', () => {
    expect(
      fitNotificationList({ kind: 'list', sections: [{ title: 'A', rows: [] }] }),
    ).toBeUndefined()
  })
})

describe('blocks as plain text', () => {
  const list: NotificationListBlock = {
    kind: 'list',
    sections: [
      {
        title: 'Low',
        count: 2,
        rows: [{ title: 'A', detail: 'Lock', value: '13%' }, { title: 'B' }],
      },
      { title: 'Rest', rows: [{ title: 'C', value: '20%' }] },
    ],
  }

  it('says every section and row', () => {
    expect(notificationBlocksText([list])).toBe('Low (2)\n• A · Lock · 13%\n• B\n\nRest\n• C · 20%')
  })

  it('sets one block apart from the next', () => {
    const other: NotificationListBlock = { kind: 'list', sections: [{ rows: [{ title: 'D' }] }] }
    expect(notificationBlocksText([other, other])).toBe('• D\n\n• D')
  })

  it('never drops a first row that is longer than the bound', () => {
    const words = 'word '.repeat(80).trim()
    const long = (count: number): NotificationListBlock => ({
      kind: 'list',
      sections: [{ title: 'Low', rows: [{ title: words }, ...rows(count - 1)] }],
    })
    expect(notificationBlocksText([long(1)], 100)).toMatch(/^Low\n\u2022 word .*word\u2026$/)
    expect(notificationBlocksText([long(3)], 100)).toMatch(/^Low\n\u2022 word .*word\u2026\n\+2$/)
    expect(notificationBlocksText([long(3)], 100).length).toBeLessThanOrEqual(100)
  })

  it('cuts at a whole line and says how many rows are left out', () => {
    const cut = notificationBlocksText([list], 32)
    expect(cut).toBe('Low (2)\n• A · Lock · 13%\n• B\n+1')
    expect(cut.length).toBeLessThanOrEqual(32)
  })

  it('counts a remark only when nothing else is left out', () => {
    const block = (...own: NotificationListBlock['sections'][number]['rows']) => [
      { kind: 'list' as const, sections: [{ rows: own }] },
    ]
    const remark = { title: 'The state could not be read', remark: true as const }
    expect(notificationBlocksText(block({ title: 'A' }, { title: 'B' }, remark), 8)).toBe(
      '\u2022 A\n+1',
    )
    expect(notificationBlocksText(block({ title: 'A' }, remark), 8)).toBe('\u2022 A\n+1')
  })
})

const sectionsOf = (block: NotificationBlock): readonly NotificationListSection[] =>
  block.kind === 'list' ? block.sections : []

describe('the blocks a message carries', () => {
  const row = (at: number) => ({ title: `${at} ${'x'.repeat(990)}` })
  const many = Array.from({ length: 300 }, (_, at) => row(at))

  it('are bounded, count what they lost, and keep a failed row that came last', () => {
    const failed = { title: 'Archive', tone: 'danger' as const }
    const carried = carriedBlocks(
      [
        { kind: 'list', sections: [{ rows: many }] },
        { kind: 'list', sections: [{ rows: [...many, failed] }] },
      ],
      { more: PLAIN_MORE, body: 'said' },
    )
    const kept = carried.blocks.map((block) => sectionsOf(block).flatMap((section) => section.rows))
    expect(kept[1]?.at(-1)).toEqual(failed)
    expect(kept.flat().length + carried.left).toBe(601)
    expect(JSON.stringify(carried).length).toBeLessThan(NOTIFICATION_BLOCKS_CARRIED_MAX * 1.1)
    expect(writeNotificationBlocks(carried.blocks, { max: 500, left: carried.left }).left).toBe(600)
  })

  it('lose no urgent row of one block to harmless rows of another', () => {
    const urgent = many.slice(0, 80).map((kept) => ({ ...kept, tone: 'danger' as const }))
    for (const rows of [
      [many, urgent],
      [urgent, many],
    ]) {
      const carried = carriedBlocks(
        rows.map((own) => ({ kind: 'list', sections: [{ rows: own }] })),
        { more: PLAIN_MORE, body: 'said' },
      )
      const kept = carried.blocks.flatMap((block) => sectionsOf(block).flatMap((own) => own.rows))
      expect(kept.filter(({ tone }) => tone === 'danger')).toHaveLength(80)
      expect(kept.length).toBeGreaterThan(80)
      expect(kept.length + carried.left).toBe(380)
    }
  })

  it('are bounded in the bytes that are stored, section titles and letters included', () => {
    const titled = Array.from({ length: 2000 }, (_, at) => ({
      title: `${at} ${'\u5907'.repeat(80)}`,
      rows: [{ title: 'A' }],
    }))
    const empty = Array.from({ length: 2000 }, () => ({ title: 'x'.repeat(200), rows: [] }))
    for (const sections of [titled, [...empty, { rows: [{ title: 'A' }] }]]) {
      const sent = sections.flatMap((section) => section.rows).length
      const carried = carriedBlocks([{ kind: 'list', sections }], {
        more: PLAIN_MORE,
        body: 'said',
      })
      const kept = carried.blocks.flatMap((block) => sectionsOf(block).flatMap((own) => own.rows))
      expect(Buffer.byteLength(JSON.stringify(carried))).toBeLessThan(
        NOTIFICATION_BLOCKS_CARRIED_MAX + 200,
      )
      expect(kept.length).toBeGreaterThan(0)
      expect(kept.length + carried.left).toBe(sent)
    }
  })

  it('keep no harmless row when not even the urgent ones fit', () => {
    const urgent = many.map((kept) => ({ ...kept, tone: 'warning' as const }))
    const carried = carriedBlocks(
      [many, urgent].map((own) => ({ kind: 'list', sections: [{ rows: own }] })),
      { more: PLAIN_MORE, body: 'said' },
    )
    const kept = carried.blocks.flatMap((block) => sectionsOf(block).flatMap((own) => own.rows))
    expect(kept.length).toBeGreaterThan(90)
    expect(kept.every(({ tone }) => tone === 'warning')).toBe(true)
  })
})

describe('the order of blocks said as text', () => {
  const failed = { title: 'Bad', tone: 'danger' as const }
  const one = { title: 'One', rows: [{ title: 'A' }, failed, { title: 'B' }] }
  const list = (...sections: NotificationListSection[]) => [{ kind: 'list' as const, sections }]

  it('is the order they were sent in when all of them fit', () => {
    expect(notificationBlocksText(list(one), 100)).toBe('One\n• A\n• Bad\n• B')
  })

  it('puts the urgent rows first when it is cut, and says a title once for rows that follow', () => {
    expect(notificationBlocksText(list(one), 16)).toBe('One\n• Bad\n• A\n+1')
  })

  it('puts them first when rows were lost before', () => {
    const { text } = writeNotificationBlocks(list(one), { max: 100, left: 5 })
    expect(text).toBe('One\n• Bad\n• A\n• B\n+5')
  })

  it('leaves no row under a title that is not its own', () => {
    const blocks = list({ title: 'One', rows: [failed] }, { rows: [{ title: 'A' }] })
    expect(notificationBlocksText(blocks, 100)).toBe('One\n• Bad\n\n• A')
    const table = writeNotificationBlocks(blocks, { max: 9000, style: 'html-table' }).text
    expect(table).toMatch(/Bad.*<tr><td colspan="2"[^>]*><\/td><\/tr>.*A</)
  })
})

describe('the style a kind gets', () => {
  it('is no markup unless the kind also takes the format it is written in', () => {
    expect(blocksTextStyle({ format: ['text'], listStyle: 'html-table' })).toBe('text')
    expect(blocksTextStyle({ format: ['text', 'markdown'], listStyle: 'html' })).toBe('text')
    expect(blocksTextStyle({ format: ['text', 'html'], listStyle: 'whatsapp' })).toBe('text')
    expect(blocksTextStyle({ format: ['text', 'html', 'markdown'] })).toBe('text')
    expect(blocksTextStyle({ format: ['text', 'html'], listStyle: 'html' })).toBe('html')
  })
})
