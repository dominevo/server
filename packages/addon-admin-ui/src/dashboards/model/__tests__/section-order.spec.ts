/** Sections keep their order on every size until a person moves one. */
import {
  type DashboardBreakpoint,
  DashboardBreakpointSchema,
  type DashboardPage,
  type DashboardSection,
  type SectionPos,
} from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { at, pos, widget } from '../../__fixtures__/documents'
import { layoutFor } from '../derive'
import { type DashboardDraft, type DraftAction, draftOf, draftReducer, isDirty } from '../draft'
import { readingOrder } from '../layout'

const section = (id: string): DashboardSection => ({
  id,
  title: id,
  widgets: [widget(`in-${id}`, 'device-tile', [101])],
})
const placed = (id: string, x: number, y: number, w: number, rows: number): SectionPos =>
  pos(id, x, y, w, at(`in-${id}`, 0, 0, 2, rows))

const NAMES = ['living', 'kitchen', 'bedroom', 'garden']

function start(breakpoint: DashboardBreakpoint, sections: readonly SectionPos[]): DashboardDraft {
  const page: DashboardPage = {
    id: 'pagehome',
    title: 'Home',
    sections: sections.map(({ id }) => section(id)),
    layouts: { [breakpoint]: { sections: [...sections] } },
  }
  return draftOf({ id: 'dash1', revision: 1, content: { title: 'Our home', pages: [page] } })
}

const play = (draft: DashboardDraft, ...actions: readonly DraftAction[]): DashboardDraft =>
  actions.reduce(draftReducer, draft)

function sectionsOn(draft: DashboardDraft, breakpoint: DashboardBreakpoint): readonly SectionPos[] {
  const [page] = draft.content.pages
  if (!page) throw new Error('no page')
  return layoutFor(page, breakpoint).layout.sections
}

/** The order the eye meets them in. */
const seen = (draft: DashboardDraft, breakpoint: DashboardBreakpoint): readonly string[] =>
  sectionsOn(draft, breakpoint)
    .toSorted(readingOrder)
    .map(({ id }) => id)

const moveTo = (
  breakpoint: DashboardBreakpoint,
  id: string,
  x: number,
  y: number,
): DraftAction => ({ type: 'move', breakpoint, target: { kind: 'section', id }, to: { x, y } })

const resized = (breakpoint: DashboardBreakpoint, id: string, rows: number): DraftAction => ({
  type: 'resize',
  breakpoint,
  target: { kind: 'widget', id: `in-${id}` },
  rect: { x: 0, y: 0, w: 2, h: rows },
})

const desktop = (): DashboardDraft =>
  start('desktop', [
    placed('living', 0, 0, 8, 2),
    placed('kitchen', 8, 0, 4, 2),
    placed('bedroom', 0, 2, 6, 1),
    placed('garden', 8, 2, 4, 1),
  ])

/** The widget of the living room, tall enough to push the bedroom under the garden. */
const growing: readonly (readonly [string, readonly DraftAction[]])[] = [
  [
    'adding a widget',
    [
      {
        type: 'add-widget',
        sectionId: 'living',
        widget: widget('tilenew1', 'device-tile', [102]),
        size: { w: 8, h: 2 },
      },
    ],
  ],
  [
    'copying a widget',
    ['copy0001', 'copy0002', 'copy0003', 'copy0004'].map((copyId) => ({
      type: 'copy-widget',
      widgetId: 'in-living',
      copyId,
    })),
  ],
  ['resizing a widget', [resized('desktop', 'living', 5)]],
]

describe('the order of the sections', () => {
  it.each(growing)('does not change by %s, on the sizes nobody arranged', (_name, actions) => {
    const draft = play(desktop(), ...actions)
    expect(seen(draft, 'phone')).toEqual(NAMES)
    expect(seen(draft, 'tablet')).toEqual(NAMES)
    expect(sectionsOn(draft, 'desktop').map(({ id }) => id)).toEqual(NAMES)
  })

  it('does not change on a wider size when a section grows on the one it comes from', () => {
    const names = ['living', 'kitchen', 'scenes']
    const tablet = start('tablet', [
      placed('living', 0, 0, 4, 1),
      placed('kitchen', 4, 0, 4, 3),
      placed('scenes', 0, 1, 4, 1),
    ])
    for (const rows of [1, 2, 3, 4, 5]) {
      const draft = play(tablet, resized('tablet', 'living', rows))
      expect(seen(draft, 'desktop')).toEqual(names)
      expect(seen(draft, 'phone')).toEqual(names)
    }
  })

  it('does not let a section pass one that is pushed down above it, on the size shown', () => {
    const draft = play(
      start('desktop', [
        placed('living', 0, 0, 6, 1),
        placed('kitchen', 0, 1, 10, 1),
        placed('scenes', 8, 2, 4, 1),
      ]),
      resized('desktop', 'living', 4),
    )
    expect(sectionsOn(draft, 'desktop').map(({ id, y }) => [id, y])).toEqual([
      ['living', 0],
      ['kitchen', 4],
      ['scenes', 5],
    ])
  })

  it('does not change by making a section wider', () => {
    const draft = play(desktop(), {
      type: 'resize',
      breakpoint: 'desktop',
      target: { kind: 'section', id: 'bedroom' },
      rect: { x: 0, y: 2, w: 12, h: 1 },
    })
    expect(seen(draft, 'desktop')).toEqual(NAMES)
    expect(seen(draft, 'phone')).toEqual(NAMES)
  })

  it('changes where a person moves a section, and on the sizes that follow', () => {
    const draft = play(desktop(), ...(growing[2]?.[1] ?? []), moveTo('desktop', 'garden', 0, 0))
    expect(seen(draft, 'phone')).toEqual(['garden', 'living', 'kitchen', 'bedroom'])
  })

  it('moves only the section the person moved, whatever grew before', () => {
    const draft = play(
      desktop(),
      resized('desktop', 'living', 5),
      moveTo('desktop', 'living', 0, 9),
    )
    expect(seen(draft, 'phone')).toEqual(['kitchen', 'bedroom', 'living', 'garden'])
  })

  it('is as saved once a section is moved and put back', () => {
    const away = play(desktop(), moveTo('desktop', 'garden', 0, 0))
    expect(isDirty(away)).toBe(true)
    const back = play(away, moveTo('desktop', 'garden', 8, 3))
    expect(seen(back, 'phone')).toEqual(NAMES)
    expect(isDirty(back)).toBe(false)
  })

  it('has a new section last, whatever grew before', () => {
    const draft = play(desktop(), resized('desktop', 'living', 5), {
      type: 'add-section',
      pageId: 'pagehome',
      section: section('scenes'),
    })
    expect(seen(draft, 'phone')).toEqual([...NAMES, 'scenes'])
  })

  it('survives any run of edits that moves no section', () => {
    let state = 7
    const random = (below: number): number => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0
      return (state >>> 8) % below
    }
    let draft = desktop()
    for (let edit = 0; edit < 150; edit += 1) {
      const id = NAMES[random(NAMES.length)] ?? 'living'
      draft = play(draft, resized('desktop', id, 1 + random(6)))
      for (const breakpoint of DashboardBreakpointSchema.options) {
        expect(sectionsOn(draft, breakpoint).map((one) => one.id)).toEqual(NAMES)
      }
      expect(seen(draft, 'phone')).toEqual(NAMES)
      expect(seen(draft, 'tablet')).toEqual(NAMES)
    }
  })
})
