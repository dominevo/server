/** The `figures` and `steps` blocks (planning#1609): how they are drawn, paged, cut and said. */
import { describe, expect, it } from 'vitest'
import {
  carriedBlocks,
  closedNotificationText,
  judgeNotificationBlocks,
  NOTIFICATION_BLOCKS_CARRIED_MAX,
  NOTIFICATION_FIGURES_MAX,
  NOTIFICATION_MAX_BLOCKS,
  type NotificationContentNode,
  type NotificationFigure,
  type NotificationFiguresBlock,
  type NotificationStep,
  type NotificationStepsBlock,
  notificationBlocksClosed,
  notificationBlocksText,
  PLAIN_MORE,
  WIDGET_MAX_NODES,
  writeNotificationBlocks,
} from '../../index.js'

const MORE = (left: number | null): string => (left === null ? 'and more' : `and ${left} more`)

function judged(...blocks: unknown[]) {
  const verdict = judgeNotificationBlocks(blocks, MORE)
  if (!verdict.ok) throw new Error(`${verdict.reason} ${verdict.detail ?? ''}`)
  return verdict
}
const refusal = (...blocks: unknown[]): string => {
  const verdict = judgeNotificationBlocks(blocks)
  return verdict.ok ? 'ok' : verdict.reason
}
function nodesOf(node: NotificationContentNode): NotificationContentNode[] {
  if (node.kind === 'list') return [node, ...nodesOf(node.item)]
  return [node, ...('children' in node ? node.children.flatMap(nodesOf) : [])]
}
const listsOf = (tree: NotificationContentNode) =>
  nodesOf(tree).flatMap((node) => (node.kind === 'list' ? [node] : []))

const FIGURES: NotificationFiguresBlock = {
  kind: 'figures',
  title: '22:00\u201307:00',
  figures: [
    { value: '5', label: 'people', detail: 'yesterday 2' },
    { value: '14', label: 'vehicles' },
  ],
}
const figures = (count: number, extra: Partial<NotificationFigure> = {}) => ({
  kind: 'figures' as const,
  figures: Array.from({ length: count }, (_, at) => ({
    value: `${at}`,
    label: 'people',
    ...extra,
  })),
})
const STEPS: NotificationStepsBlock = {
  kind: 'steps',
  title: 'Main moments',
  steps: [
    { time: '00:12', text: 'Person', value: '18 s' },
    { time: '06:42', text: 'Person, package', value: '41 s' },
  ],
  more: 20,
}
const steps = (count: number, extra: Partial<NotificationStep> = {}): NotificationStepsBlock => ({
  kind: 'steps',
  steps: Array.from({ length: count }, (_, at) => ({ time: '10:00', text: `S${at}`, ...extra })),
})

describe('figures', () => {
  it.each([
    [1, 1],
    [3, 3],
    [4, 4],
    [5, 3],
    [6, 3],
    [8, 4],
  ])('%i of them stand in %i columns', (count, cols) => {
    expect(listsOf(judged(figures(count)).content.tree)[0]).toMatchObject({ cols, even: true })
  })

  it('gives every text of a tile room to be placed in: with `align` alone the phone draws nothing', () => {
    const texts = listsOf(judged(FIGURES).content.tree)
      .flatMap(nodesOf)
      .filter((node) => node.kind === 'text')
    expect(texts).toHaveLength(3)
    for (const node of texts) expect(node).toMatchObject({ align: 'center', grow: true })
  })

  it('draws a second line only for the figure that has one', () => {
    const items = judged(FIGURES).content.data.collections['b0.figures']
    expect(items?.map((item) => item['second']?.v)).toEqual([true, undefined])
  })

  it('inks a value by its tone, and the others as any text', () => {
    const [verdict, count] =
      judged({
        kind: 'figures',
        figures: [
          { value: 'Yes', label: 'AI check', tone: 'success' },
          { value: '2', label: 'vehicles' },
        ],
      }).content.data.collections['b0.figures'] ?? []
    expect([verdict?.['ink']?.v, count?.['ink']?.v]).toEqual(['success', 'foreground'])
  })

  it('is whole while every word fits its tile, and not when one is cut', () => {
    expect(judged(FIGURES).whole).toBe(true)
    expect(judged(figures(1, { value: 'x'.repeat(25) })).whole).toBe(false)
    expect(
      judged(figures(4, { label: 'a label of many words that no tile has room for' })).whole,
    ).toBe(false)
  })

  it('are said as "label: value", with no total of their own when closed', () => {
    expect(notificationBlocksText([FIGURES])).toBe(
      '22:00\u201307:00\n\u2022 people: 5 \u00B7 yesterday 2\n\u2022 vehicles: 14',
    )
    expect(closedNotificationText('Night', notificationBlocksClosed([FIGURES], MORE))).toEqual({
      title: 'Night',
      body: 'people: 5\nvehicles: 14',
    })
  })
})

describe('steps', () => {
  it('keeps their order and closes with what its sender left out', () => {
    const { content, whole } = judged(STEPS)
    const items = content.data.collections['b0.steps'] ?? []
    expect(items.map((item) => [item['time']?.v, item['text']?.v, item['value']?.v])).toEqual([
      ['00:12', 'Person', '18 s'],
      ['06:42', 'Person, package', '41 s'],
    ])
    expect(items.map((item) => item['rest']?.v)).toEqual([undefined, 'and 20 more'])
    expect(whole).toBe(true)
  })

  it('has a dot only when a step has a mark, and a colour wins over a tone', () => {
    const dots = (...own: NotificationStep[]) =>
      (judged({ kind: 'steps', steps: own }).content.data.collections['b0.steps'] ?? []).map(
        (item) => item['dot']?.v,
      )
    expect(dots({ text: 'A' }, { text: 'B' })).toEqual([undefined, undefined])
    expect(
      dots(
        { text: 'A', tone: 'info' },
        { text: 'B' },
        { text: 'C', tone: 'info', color: '#112233' },
      ),
    ).toEqual(['info', 'subtle', '#112233'])
  })

  it('stretches nothing: a page would share its height equally and cut the taller texts', () => {
    const own = nodesOf(judged(steps(9, { tone: 'info', detail: 'D' })).content.tree)
    expect(own.filter((node) => 'stretch' in node && node.stretch === true)).toEqual([])
  })

  it('turns pages as a list does, with its title on each', () => {
    const { content } = judged({ ...steps(14), title: 'Trip' })
    const [list] = listsOf(content.tree)
    expect(list).toMatchObject({ limit: 6, paged: true })
    const headed = (content.data.collections['b0.steps'] ?? []).flatMap((item, at) =>
      item['headed']?.v === true ? [at] : [],
    )
    expect(headed).toEqual([0, 6, 12])
  })

  it('adds what does not travel to what its sender left out', () => {
    const { content, whole } = judged({ ...steps(400), more: 5 })
    const items = content.data.collections['b0.steps'] ?? []
    expect(items.length).toBeLessThan(400)
    expect(items.at(-1)?.['rest']?.v).toBe(`and ${405 - items.length} more`)
    expect(whole).toBe(false)
  })

  it('are said with the time in front, in every style, with the true remainder', () => {
    expect(notificationBlocksText([STEPS], 500, 'and {{count}} more')).toBe(
      'Main moments\n\u2022 00:12 Person \u00B7 18 s\n\u2022 06:42 Person, package \u00B7 41 s\nand 20 more',
    )
    for (const style of ['text', 'html', 'html-table', 'markdown'] as const) {
      const said = writeNotificationBlocks([FIGURES, STEPS], { max: 2000, style, more: PLAIN_MORE })
      for (const words of ['14', 'yesterday 2', '00:12 Person', '41 s', '+20'])
        expect(said.text).toContain(words)
      expect(said.left).toBe(20)
    }
  })

  it('count every step in the closed title', () => {
    expect(closedNotificationText('Night', notificationBlocksClosed([STEPS], MORE)).title).toBe(
      'Night \u00B7 22',
    )
  })

  it('keep the urgent steps when a message carries too many, in the order they happened', () => {
    const many = steps(3000, { detail: 'x'.repeat(100) })
    const urgent = { time: '23:59', text: 'Failed', tone: 'danger' as const }
    const carried = carriedBlocks([{ ...many, steps: [...many.steps, urgent], more: 7 }], {
      more: PLAIN_MORE,
      body: 'said',
    })
    const [kept] = carried.blocks
    if (kept?.kind !== 'steps') throw new Error('no steps')
    expect(kept.steps.at(-1)).toEqual(urgent)
    expect(kept.more).toBe(7)
    expect(kept.steps.length + carried.left).toBe(3001)
    expect(JSON.stringify(carried).length).toBeLessThan(NOTIFICATION_BLOCKS_CARRIED_MAX * 1.1)
  })
})

describe('the three kinds together', () => {
  const list = { kind: 'list', sections: [{ title: 'S', rows: [{ title: 'A', detail: 'B' }] }] }
  const kinds: unknown[] = [
    figures(NOTIFICATION_FIGURES_MAX, { detail: 'D', tone: 'info' }),
    STEPS,
    steps(300, { tone: 'info', detail: 'D' }),
    list,
  ]

  it('fit what the released renderer takes, in every mix', () => {
    for (const a of kinds)
      for (const b of kinds)
        for (const set of [
          [a, b],
          [a, b, b, a],
        ]) {
          const { content } = judged(...set)
          expect(set.length).toBeLessThanOrEqual(NOTIFICATION_MAX_BLOCKS)
          expect(content.minRenderer).toBe(1)
          expect(nodesOf(content.tree).length).toBeLessThanOrEqual(WIDGET_MAX_NODES)
        }
  })

  it('refuses what it cannot read', () => {
    expect(refusal({ kind: 'figures', figures: [] })).not.toBe('ok')
    expect(refusal(figures(NOTIFICATION_FIGURES_MAX + 1))).not.toBe('ok')
    expect(refusal({ kind: 'steps', steps: [] })).not.toBe('ok')
    expect(refusal({ kind: 'steps', steps: [{ text: 'A', color: 'red' }] })).not.toBe('ok')
    expect(refusal({ kind: 'chart' })).toBe('unknown-block')
  })
})
