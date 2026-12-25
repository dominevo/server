/**
 * A drawing may take the place of the text of its message only when the phone shows ALL of it
 * (planning#1607): every row, and every word of every row. The numbers were read off pictures of the
 * renderer the iPhone app has since 0.1.222.
 */
import { describe, expect, it } from 'vitest'
import {
  DRAWN_WIDTH,
  drawnTextLines,
  drawnTextWidth,
  judgeNotificationBlocks,
  NOTIFICATION_LIST_MAX_VALUE,
  NOTIFICATION_MAX_BLOCKS,
  type NotificationContentNode,
  type NotificationListRow,
  notificationBlocksText,
} from '../../index.js'

const REASON =
  'the package could not be unpacked because the disk is full, and the temporary folder could not be emptied before the third attempt was stopped by the hub, which then went back to the version it had before'
const LONG_TITLE = 'Quarterly review of the shared budget with the whole planning group'

function judge(rows: readonly NotificationListRow[], title = 'All') {
  const verdict = judgeNotificationBlocks([{ kind: 'list', sections: [{ title, rows }] }])
  if (!verdict.ok) throw new Error(`${verdict.reason} ${verdict.detail ?? ''}`)
  return verdict
}
const textsOf = (node: NotificationContentNode): NotificationContentNode[] =>
  node.kind === 'text'
    ? [node]
    : node.kind === 'list'
      ? textsOf(node.item)
      : 'children' in node
        ? node.children.flatMap(textsOf)
        : []
const linesOf = (rows: readonly NotificationListRow[], bind: string): unknown => {
  const node = textsOf(judge(rows).content.tree).find((n) => n.kind === 'text' && n.bind === bind)
  return node?.kind === 'text' ? node.lines : 'not drawn'
}

describe('the lines the phone needs for a text', () => {
  // As drawn at 343 points: 191 characters of a title need more than four lines, 180 of a small one four.
  it.each([
    ['a short title', 'Barn door', 'm', 1],
    ['a long title', REASON.slice(0, 140), 'm', 4],
    ['a reason in small letters', REASON.slice(0, 150), 's', 4],
  ] as const)('%s', (_name, text, size, most) => {
    const lines = drawnTextLines(text, size, DRAWN_WIDTH.usual - 24)
    expect(lines).toBeLessThanOrEqual(most)
    expect(lines).toBeGreaterThanOrEqual(most - 1)
  })

  it('never thinks a text narrower than the system font draws it', () => {
    // Widths of the system font at 14 points, measured.
    expect(drawnTextWidth('18:00\u201319:30', 'm')).toBeGreaterThanOrEqual(80.8 * 0.95)
    expect(drawnTextWidth(LONG_TITLE, 'm')).toBeGreaterThan(LONG_TITLE.length * 6.5)
  })

  it('breaks a word that is longer than the line, and at a line break', () => {
    expect(drawnTextLines('x'.repeat(100), 'm', 200)).toBe(4)
    expect(drawnTextLines('one\ntwo', 'm', 200)).toBe(2)
  })
})

describe('a list that is not shown whole', () => {
  it('lets a long title and a long second line run over four lines, and a short list over one', () => {
    const long = [{ title: LONG_TITLE, detail: REASON.slice(0, 90) }, { title: 'Bins' }]
    expect(linesOf(long, '$.name')).toBe(4)
    expect(linesOf(long, '$.detail')).toBe(4)
    expect(linesOf([{ title: 'A', value: '07:00 AM\u201308:00 AM' }], '$.note')).toBe(4)
    expect(linesOf([{ title: 'A', value: '18:00' }], '$.note')).toBeUndefined()
    expect(linesOf([{ title: 'Bins', detail: 'High street' }], '$.name')).toBeUndefined()
    expect(linesOf([{ title: 'Bins', detail: 'High street' }], '$.detail')).toBeUndefined()
  })

  it.each<readonly [string, boolean, NotificationListRow[]]>([
    ['short rows', true, [{ title: 'Barn door', value: 'open', tone: 'danger' }]],
    ['a title of two lines', true, [{ title: LONG_TITLE, value: '18:00' }]],
    ['a second line of ninety characters', true, [{ title: 'A', detail: REASON.slice(0, 90) }]],
    ['versions', true, [{ title: 'Media', value: '1.20.3 \u2192 1.21.0', tone: 'info' }]],
    ['a reason of 200 characters', false, [{ title: 'Media', detail: REASON }]],
    ['a title of 191 characters', false, [{ title: REASON.slice(0, 191) }]],
    [
      'a value wider than half the row: it wraps',
      true,
      [{ title: 'A', value: 'waiting for the second node' }],
    ],
    ['a value that is cut', false, [{ title: 'A', value: 'i'.repeat(41) }]],
    ['one long row among short ones', false, [{ title: 'A' }, { title: 'B', detail: REASON }]],
  ])('%s: %s', (_name, whole, rows) => {
    expect(judge(rows).whole).toBe(whole)
  })

  it('is one whose heading is cut', () => {
    expect(judge([{ title: 'A' }], 'A heading of a section').whole).toBe(true)
    expect(judge([{ title: 'A' }], REASON).whole).toBe(false)
  })

  it('is one whose rows do not all travel', () => {
    const rows = (count: number) => Array.from({ length: count }, (_, i) => ({ title: `Row ${i}` }))
    expect(judge(rows(200)).whole).toBe(true)
    expect(judge(rows(201)).whole).toBe(false)
    expect(judge(rows(1000)).whole).toBe(false)
  })

  it('is one of several whose tall rows run past the area of the phone', () => {
    const list = {
      kind: 'list' as const,
      sections: [
        { title: REASON.slice(0, 90), rows: [{ title: LONG_TITLE, detail: REASON.slice(0, 90) }] },
      ],
    }
    const wholeOf = (count: number): boolean => {
      const verdict = judgeNotificationBlocks(Array.from({ length: count }, () => list))
      if (!verdict.ok) throw new Error(verdict.reason)
      return verdict.whole
    }
    expect(wholeOf(1)).toBe(true)
    expect(wholeOf(NOTIFICATION_MAX_BLOCKS)).toBe(false)
  })

  it('keeps every word for the text of the message', () => {
    const { blocks } = judge([{ title: 'Media', detail: REASON }])
    expect(notificationBlocksText(blocks)).toContain(REASON)
  })

  it('puts fewer tall rows on a page, so the phone keeps the pager', () => {
    const { content, whole } = judge(
      Array.from({ length: 9 }, () => ({ title: LONG_TITLE, detail: REASON.slice(0, 90) })),
    )
    const list = content.tree.kind === 'column' ? content.tree.children[0] : undefined
    expect(list?.kind === 'list' ? list.limit : 0).toBeLessThan(6)
    expect(whole).toBe(true)
  })

  it('has a value no longer than what is drawn of one', () => {
    expect(NOTIFICATION_LIST_MAX_VALUE).toBe(40)
  })
})
