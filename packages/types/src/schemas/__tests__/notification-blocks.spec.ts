import { describe, expect, it } from 'vitest'
import {
  fitNotificationList,
  judgeNotificationBlocks,
  NOTIFICATION_LIST_MAX_ROWS,
  NOTIFICATION_LIST_MAX_SECTIONS,
  NOTIFICATION_LIST_MAX_TEXT,
  NOTIFICATION_MAX_BLOCKS,
  type NotificationContent,
  type NotificationContentNode,
  type NotificationListBlock,
  type NotificationListRow,
  notificationBlocksText,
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

  it('fits the content bound at the most rows a list may hold', () => {
    const sections = Array.from({ length: NOTIFICATION_LIST_MAX_SECTIONS }, (_, i) => ({
      title: 'A day of the week',
      count: 2,
      rows: rows(i < 20 ? 3 : 2, {
        detail: 'x'.repeat(60),
        value: '06:00',
        valueTone: 'info',
        tone: 'info',
      }),
    }))
    expect(refusal({ sections })).toBe('ok')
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

  it('refuses blocks that do not fit together, by name', () => {
    expect(refusalOfAll([alone(9, 'x'), alone(9, 'x'), alone(9, 'x')])).toBe(
      'blocks-too-tall blocks',
    )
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
      { sections: [{ rows: [{ title: 'x'.repeat(NOTIFICATION_LIST_MAX_TEXT + 1) }] }] },
    ],
    [
      'too many rows over its sections',
      { sections: [{ rows: rows(NOTIFICATION_LIST_MAX_ROWS) }, { rows: rows(1) }] },
    ],
  ])('%s', (_, list) => {
    expect(refusal(list)).toMatch(/^bad-shape blocks\.0/)
  })

  it('bounds it before it is read whole, and never repeats a value', () => {
    expect(refusal({ sections: Array<string>(40_000).fill('secret') })).toBe(
      'too-large draft budget: values',
    )
    expect(refusal({ sections: [{ rows: [{ title: 1, note: 'secret' }] }] })).not.toContain(
      'secret',
    )
  })
})

describe('a list brought within the bounds', () => {
  it('cuts texts and rows, keeps the count, drops what says nothing', () => {
    const fit = fitNotificationList({
      kind: 'list',
      sections: [
        { title: 'Empty', count: 0, rows: [] },
        {
          title: 'Many',
          count: 150,
          rows: [{ title: ' ' }, { title: 'y'.repeat(300), detail: '' }, ...rows(150)],
        },
        { title: 'Past the bound', rows: rows(1) },
      ],
    })
    expect(
      fit?.sections.map((section) => [section.title, section.count, section.rows.length]),
    ).toEqual([['Many', 150, NOTIFICATION_LIST_MAX_ROWS]])
    expect(fit?.sections[0]?.rows[0]).toEqual({
      title: `${'y'.repeat(NOTIFICATION_LIST_MAX_TEXT - 1)}…`,
    })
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

  it('cuts at a whole line and says how many rows are left out', () => {
    const cut = notificationBlocksText([list], 32)
    expect(cut).toBe('Low (2)\n• A · Lock · 13%\n+2')
    expect(cut.length).toBeLessThanOrEqual(32)
  })
})
