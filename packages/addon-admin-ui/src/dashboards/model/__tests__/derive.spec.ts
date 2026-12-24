import {
  DashboardBreakpointSchema,
  type DashboardPage,
  DashboardPageSchema,
  type DashboardSection,
  type GridItem,
  type PageLayout,
  PageLayoutSchema,
  type SectionPos,
} from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { layoutFor, readLayout, reconcile, sectionItem, withLayout } from '../derive'
import { overlaps } from '../layout'

const at = (id: string, x: number, y: number, w: number, h: number): GridItem => ({
  id,
  x,
  y,
  w,
  h,
})

const section = (id: string, ...widgetIds: string[]): DashboardSection => ({
  id,
  title: '',
  widgets: widgetIds.map((widget) => ({
    id: widget,
    source: 'core',
    widgetId: 'device-tile',
    devices: [],
    config: {},
  })),
})

const pos = (id: string, x: number, y: number, w: number, ...widgets: GridItem[]): SectionPos => ({
  id,
  x,
  y,
  w,
  widgets,
})

const pageOf = (
  sections: DashboardSection[],
  layouts: DashboardPage['layouts'],
): DashboardPage => ({ id: 'pageaaaa', title: '', sections, layouts })

function sectionOf(layout: PageLayout | undefined, id: string): SectionPos {
  const found = layout?.sections.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`no section ${id}`)
  return found
}

/** The hub's own rule for "exactly once, inside the columns", plus no overlap. */
function expectSound(page: DashboardPage): void {
  const parsed = DashboardPageSchema.safeParse(page)
  expect(parsed.error?.issues.map((issue) => issue.message) ?? []).toEqual([])
  for (const breakpoint of DashboardBreakpointSchema.options) {
    const layout = page.layouts[breakpoint]
    if (!layout) continue
    for (const items of [
      layout.sections.map(sectionItem),
      ...layout.sections.map((placed) => placed.widgets),
    ]) {
      for (const [index, item] of items.entries()) {
        for (const other of items.slice(index + 1)) expect(overlaps(item, other)).toBe(false)
      }
    }
  }
}

const desktop: PageLayout = {
  sections: [
    pos('sectaaaa', 0, 0, 8, at('widgaaaa', 0, 0, 6, 2), at('widgbbbb', 6, 0, 2, 1)),
    pos('sectbbbb', 8, 0, 4, at('widgcccc', 0, 0, 2, 1)),
  ],
}
const home = pageOf(
  [section('sectaaaa', 'widgaaaa', 'widgbbbb'), section('sectbbbb', 'widgcccc')],
  { desktop },
)

describe('layoutFor', () => {
  it('answers a stored layout as it is', () => {
    expect(layoutFor(home, 'desktop')).toEqual({ layout: desktop, derived: false })
  })

  it('derives the phone in reading order with the width clamped', () => {
    const { layout, derived } = layoutFor(home, 'phone')
    expect(derived).toBe(true)
    expect(layout.sections).toEqual([
      pos('sectaaaa', 0, 0, 4, at('widgaaaa', 0, 0, 4, 2), at('widgbbbb', 0, 2, 2, 1)),
      pos('sectbbbb', 0, 3, 4, at('widgcccc', 0, 0, 2, 1)),
    ])
    expectSound(withLayout(home, 'phone', layout))
  })

  it('derives from the next larger layout, else from the nearest smaller', () => {
    const one = (w: number): PageLayout => ({
      sections: [pos('sectaaaa', 0, 0, w, at('widgaaaa', 0, 0, w, 1))],
    })
    const sections = [section('sectaaaa', 'widgaaaa')]
    const width = (layouts: DashboardPage['layouts'], of: 'phone' | 'tablet' | 'desktop'): number =>
      sectionOf(layoutFor(pageOf(sections, layouts), of).layout, 'sectaaaa').w

    expect(width({ tablet: one(3), desktop: one(2) }, 'phone')).toBe(3)
    expect(width({ phone: one(3), desktop: one(2) }, 'tablet')).toBe(2)
    expect(width({ phone: one(3), tablet: one(2) }, 'desktop')).toBe(2)
    expect(width({ phone: one(3) }, 'desktop')).toBe(3)
  })

  it('shows a widget added on the desktop on a phone nobody edited', () => {
    const added = reconcile({
      ...home,
      sections: [
        section('sectaaaa', 'widgaaaa', 'widgbbbb', 'widgnew1'),
        section('sectbbbb', 'widgcccc'),
      ],
    })
    const phone = layoutFor(added, 'phone').layout
    expect(sectionOf(phone, 'sectaaaa').widgets.map((item) => item.id)).toContain('widgnew1')
    expectSound(withLayout(added, 'phone', phone))
  })
})

describe('withLayout', () => {
  it('editing the phone stores only the phone', () => {
    const { layout } = layoutFor(home, 'phone')
    const edited = reconcile(withLayout(home, 'phone', layout))
    expect(Object.keys(edited.layouts).sort()).toEqual(['desktop', 'phone'])
    expect(edited.layouts.desktop).toEqual(desktop)
    expect(home.layouts).toEqual({ desktop })
  })
})

describe('withLayout with a section that grew', () => {
  it('pushes down the section under it', () => {
    const stack = (rows: number): PageLayout => ({
      sections: [
        pos('sectaaaa', 0, 0, 12, at('widgaaaa', 0, 0, 6, rows), at('widgbbbb', 6, 0, 2, 1)),
        pos('sectbbbb', 0, 2, 12, at('widgcccc', 0, 0, 2, 1)),
      ],
    })
    const page = withLayout(home, 'desktop', stack(5))
    expect(sectionOf(page.layouts.desktop, 'sectbbbb').y).toBe(5)
    expectSound(page)
  })
})

describe('sectionItem', () => {
  it('gives a section with no widget one row, so two never share a place', () => {
    expect(sectionItem(pos('sectaaaa', 0, 3, 4))).toEqual(at('sectaaaa', 0, 3, 4, 1))
  })
})

describe('reconcile', () => {
  const phone: PageLayout = {
    sections: [
      pos('sectbbbb', 0, 0, 4, at('widgcccc', 0, 0, 4, 1)),
      pos('sectaaaa', 0, 1, 4, at('widgbbbb', 0, 0, 2, 1), at('widgaaaa', 0, 1, 4, 2)),
    ],
  }
  const both = pageOf(home.sections, { desktop, phone })

  it('changes nothing on a page already complete', () => {
    expect(reconcile(both)).toEqual(both)
  })

  it('adds a new widget to every stored layout at the first free place, with its size', () => {
    const grown: PageLayout = {
      sections: desktop.sections.map((placed) =>
        placed.id === 'sectaaaa'
          ? { ...placed, widgets: [...placed.widgets, at('widgnew1', 0, 2, 2, 2)] }
          : placed,
      ),
    }
    const page = reconcile(
      pageOf(
        [section('sectaaaa', 'widgaaaa', 'widgbbbb', 'widgnew1'), section('sectbbbb', 'widgcccc')],
        {
          desktop: grown,
          phone,
        },
      ),
    )
    expect(page.layouts.desktop).toEqual(grown)
    expect(sectionOf(page.layouts.phone, 'sectaaaa').widgets).toContainEqual(
      at('widgnew1', 0, 3, 2, 2),
    )
    expect(page.layouts.tablet).toBeUndefined()
    expectSound(page)
  })

  it('closes a gap above a section and keeps a gap above a widget', () => {
    const page = reconcile(
      pageOf([section('sectaaaa', 'widgaaaa')], {
        phone: { sections: [pos('sectaaaa', 0, 6, 4, at('widgaaaa', 0, 2, 2, 1))] },
      }),
    )
    expect(page.layouts.phone).toEqual({
      sections: [pos('sectaaaa', 0, 0, 4, at('widgaaaa', 0, 2, 2, 1))],
    })
  })

  it('a widget changing section keeps the size of its own layout, not of another', () => {
    const one = (w: number, h: number): PageLayout => ({
      sections: [pos('sectaaaa', 0, 0, 4, at('widgaaaa', 0, 0, w, h)), pos('sectbbbb', 0, h, 4)],
    })
    const page = reconcile(
      pageOf([section('sectaaaa'), section('sectbbbb', 'widgaaaa')], {
        phone: one(4, 1),
        desktop: one(3, 2),
      }),
    )
    expect(sectionOf(page.layouts.phone, 'sectbbbb').widgets).toEqual([at('widgaaaa', 0, 0, 4, 1)])
    expect(sectionOf(page.layouts.desktop, 'sectbbbb').widgets).toEqual([
      at('widgaaaa', 0, 0, 3, 2),
    ])
  })

  it('a section added in one layout keeps its width and arrangement in the others', () => {
    const added = pos('sectcccc', 0, 1, 5, at('widgdddd', 3, 0, 2, 1))
    const page = reconcile(
      pageOf([...home.sections, section('sectcccc', 'widgdddd')], {
        desktop,
        tablet: { sections: [added] },
      }),
    )
    expect(sectionOf(page.layouts.desktop, 'sectcccc')).toEqual({ ...added, y: 2 })
    expectSound(page)
  })

  it('refits a section wider than its page', () => {
    const page = reconcile(
      pageOf([section('sectaaaa', 'widgaaaa')], {
        phone: { sections: [pos('sectaaaa', 0, 0, 8, at('widgaaaa', 4, 0, 4, 1))] },
      }),
    )
    expect(page.layouts.phone?.sections).toEqual([
      pos('sectaaaa', 0, 0, 4, at('widgaaaa', 0, 0, 4, 1)),
    ])
  })

  it('keeps what a newer version wrote, a layout of a fourth breakpoint included', () => {
    const [first] = phone.sections
    if (!first) throw new Error('the fixture has a section')
    // Held in variables: a literal with a key the types do not name would not compile.
    const folded = { ...first, folded: true }
    const dense = { dense: true, sections: [folded] }
    const layouts = { wall: { sections: [] }, phone: dense }
    const later = pageOf([section('sectbbbb', 'widgcccc')], layouts)
    expect(reconcile(later)).toEqual(later)
  })

  it('drops a deleted widget and a deleted section, and closes the gap', () => {
    const page = reconcile(pageOf([section('sectaaaa', 'widgaaaa')], both.layouts))
    expect(page.layouts.phone).toEqual({
      sections: [pos('sectaaaa', 0, 0, 4, at('widgaaaa', 0, 0, 4, 2))],
    })
    expectSound(page)
  })

  it('moves a widget between sections in every layout, keeping its size in each', () => {
    const page = reconcile(
      pageOf(
        [section('sectaaaa', 'widgbbbb'), section('sectbbbb', 'widgcccc', 'widgaaaa')],
        both.layouts,
      ),
    )
    expect(sectionOf(page.layouts.phone, 'sectbbbb').widgets).toContainEqual(
      at('widgaaaa', 0, 1, 4, 2),
    )
    expectSound(page)
  })

  it('adds a new section, and pushes down the sections under one that grew', () => {
    const page = reconcile(
      pageOf(
        [...home.sections, section('sectcccc', 'widgdddd')].map((s) =>
          s.id === 'sectbbbb' ? section('sectbbbb', 'widgcccc', 'widgeeee') : s,
        ),
        both.layouts,
      ),
    )
    expect(sectionOf(page.layouts.phone, 'sectaaaa').y).toBe(2)
    expect(sectionOf(page.layouts.phone, 'sectcccc').widgets).toHaveLength(1)
    expectSound(page)
  })

  it('repairs a layout that repeats an item, and refits a section made narrower', () => {
    const narrow = pageOf(home.sections, {
      desktop: {
        sections: [
          pos(
            'sectaaaa',
            0,
            0,
            3,
            at('widgaaaa', 0, 0, 6, 2),
            at('widgbbbb', 6, 0, 2, 1),
            at('widgbbbb', 0, 9, 1, 1),
          ),
          ...desktop.sections,
        ],
      },
    })
    const page = reconcile(narrow)
    expect(sectionOf(page.layouts.desktop, 'sectaaaa').w).toBe(3)
    expectSound(page)
  })

  it('stays sound over random edits of the document', () => {
    let page = both
    let state = 11
    const random = (below: number): number => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0
      return (state >>> 8) % below
    }
    for (let edit = 0; edit < 200; edit += 1) {
      const id = String(edit).padStart(8, '0')
      const target = random(Math.max(1, page.sections.length))
      const edited = page.sections.map((s, index) => {
        if (index !== target) return s
        const widgets = random(2)
          ? [...s.widgets, ...section('unused00', `w${id}`).widgets]
          : s.widgets.slice(1)
        return { ...s, widgets }
      })
      const roll = random(8)
      const sections =
        roll === 0 && edited.length < 8
          ? [...edited, section(`s${id}`)]
          : roll === 1 && edited.length > 2
            ? edited.filter((_, index) => index !== target)
            : edited
      page = reconcile({ ...page, sections })
      expectSound(page)
      expectSound(withLayout(page, 'tablet', layoutFor(page, 'tablet').layout))
    }
  })
})

describe('reconcile keeps what a newer version wrote', () => {
  // Held in a variable: a literal with a key the types do not name would not compile.
  const pinned = { ...at('widgaaaa', 0, 0, 3, 2), pinned: { by: 'Alice' } }

  it('an unknown key of a grid item follows the widget to another section', () => {
    const page = reconcile(
      pageOf([section('sectaaaa'), section('sectbbbb', 'widgbbbb', 'widgaaaa')], {
        desktop: {
          sections: [
            pos('sectaaaa', 0, 0, 6, pinned),
            pos('sectbbbb', 6, 0, 6, at('widgbbbb', 0, 0, 2, 1)),
          ],
        },
      }),
    )
    expect(sectionOf(page.layouts.desktop, 'sectbbbb').widgets).toContainEqual({ ...pinned, x: 2 })
  })

  const wall = {
    dense: true,
    sections: [
      pos('sectaaaa', 0, 0, 10, pinned, at('widgbbbb', 3, 0, 2, 1)),
      pos('sectbbbb', 10, 0, 6, at('widgcccc', 0, 0, 2, 1)),
      pos('sectcccc', 0, 2, 10),
    ],
  }
  const wallOf = (page: DashboardPage): PageLayout =>
    PageLayoutSchema.parse(new Map(Object.entries(page.layouts)).get('wall'))
  const withWall = (sections: DashboardSection[], stored: PageLayout = wall): DashboardPage => {
    const layouts = { desktop, wall: stored }
    return reconcile(pageOf(sections, layouts))
  }

  it('a breakpoint it does not know loses a deleted widget, and keeps where a deleted section was', () => {
    const page = withWall([section('sectaaaa', 'widgbbbb'), section('sectcccc')])
    expect(wallOf(page)).toEqual({
      dense: true,
      sections: [
        pos('sectaaaa', 0, 0, 10, at('widgbbbb', 3, 0, 2, 1)),
        pos('sectbbbb', 10, 0, 6, at('widgcccc', 0, 0, 2, 1)),
        pos('sectcccc', 0, 1, 10),
      ],
    })
  })

  it('a breakpoint it does not know follows a widget to its new section, wider than any it knows', () => {
    const page = withWall([
      section('sectaaaa', 'widgbbbb'),
      section('sectbbbb', 'widgcccc', 'widgaaaa'),
      section('sectcccc'),
    ])
    expect(sectionOf(wallOf(page), 'sectbbbb')).toEqual(
      pos('sectbbbb', 10, 0, 6, at('widgcccc', 0, 0, 2, 1), { ...pinned, x: 2 }),
    )
  })

  it('a breakpoint it does not know gains a widget added to a section it places', () => {
    const page = withWall([
      section('sectaaaa', 'widgaaaa', 'widgbbbb', 'widgnew1'),
      section('sectbbbb', 'widgcccc'),
      section('sectcccc'),
    ])
    expect(sectionOf(wallOf(page), 'sectaaaa').widgets.map((item) => item.id)).toContain('widgnew1')
  })

  it('leaves such a layout alone when it already agrees, gaps between sections included', () => {
    const spaced = { sections: [pos('sectcccc', 0, 7, 16)] }
    expect(wallOf(withWall([...home.sections, section('sectcccc')], spaced))).toEqual(spaced)
  })

  it('leaves alone what is not a layout this version can read', () => {
    const layouts = { desktop, wall: { sections: 'auto' }, tv: 'mirror of desktop' }
    expect(reconcile(pageOf(home.sections, layouts)).layouts).toEqual(layouts)
  })
})

describe('readLayout, for a breakpoint older pages do not know', () => {
  const placedAll = [
    pos('sectaaaa', 0, 0, 10, at('widgaaaa', 0, 0, 6, 2), at('widgbbbb', 6, 0, 2, 1)),
    pos('sectbbbb', 10, 0, 6, at('widgcccc', 0, 0, 2, 1)),
  ]
  const read = (sections: SectionPos[]): PageLayout => {
    const layouts = { desktop, wall: { dense: true, sections } }
    return readLayout(pageOf(home.sections, layouts), 'wall', 16).layout
  }

  it('derives the position of a section and of a widget it misses', () => {
    const [first] = placedAll
    if (!first) throw new Error('the fixture has a section')
    expect(read([{ ...first, widgets: first.widgets.slice(0, 1) }])).toEqual({
      dense: true,
      sections: [first, pos('sectbbbb', 10, 0, 4, at('widgcccc', 0, 0, 2, 1))],
    })
  })

  it('ignores a position that names nothing', () => {
    const stale = pos('sectgone', 0, 0, 16, at('widggone', 0, 0, 4, 4))
    expect(read([stale, ...placedAll])).toEqual({ dense: true, sections: placedAll })
  })

  it('answers a complete layout as it is, a gap above the sections included', () => {
    const spaced = placedAll.map((placed) => ({ ...placed, y: placed.y + 3 }))
    expect(read(spaced)).toEqual({ dense: true, sections: spaced })
  })

  it('derives one not stored from the next larger layout, else the nearest smaller', () => {
    const one = (w: number): PageLayout => ({
      sections: [pos('sectaaaa', 0, 0, w, at('widgaaaa', 0, 0, w, 1))],
    })
    const layouts = { phone: one(1), tablet: one(2), desktop: one(3) }
    const page = pageOf([section('sectaaaa', 'widgaaaa')], layouts)
    const width = (columns: number): number =>
      sectionOf(readLayout(page, 'wall', columns).layout, 'sectaaaa').w
    expect([width(6), width(10), width(16)]).toEqual([2, 3, 3])
    expect(readLayout(page, 'wall', 16).derived).toBe(true)
  })

  it('phone, tablet and desktop stay strict: a position naming nothing is refused there', () => {
    const stale = { sections: [...desktop.sections, pos('sectgone', 0, 5, 4)] }
    const accepted = (layouts: DashboardPage['layouts']): boolean =>
      DashboardPageSchema.safeParse(pageOf(home.sections, layouts)).success
    const onWall = { desktop, wall: stale }
    expect([accepted({ desktop: stale }), accepted(onWall)]).toEqual([false, true])
  })
})
