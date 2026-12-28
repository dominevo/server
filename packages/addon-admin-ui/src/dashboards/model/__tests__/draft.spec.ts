import {
  type DashboardBreakpoint,
  type DashboardContent,
  DashboardContentSchema,
  type DashboardPage,
  type PageLayout,
  type SectionPos,
} from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import {
  at,
  CAMERA,
  DESKTOP,
  HOME,
  HOME_PAGE,
  PHONE,
  pos,
  widget,
} from '../../__fixtures__/documents'
import {
  type DashboardDraft,
  type DraftAction,
  draftOf,
  draftReducer,
  isDirty,
  type WidgetOptions,
} from '../draft'

const freeze = <T>(value: T): T => {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}

const saved = (content: DashboardContent, revision = 1) =>
  freeze({ id: 'dash1', revision, content })
const start = (content: DashboardContent = HOME): DashboardDraft => draftOf(saved(content))
const play = (draft: DashboardDraft, ...actions: DraftAction[]): DashboardDraft =>
  actions.reduce((state, action) => freeze(draftReducer(state, action)), draft)

function pageOf(draft: DashboardDraft, index = 0): DashboardPage {
  const page = draft.content.pages[index]
  if (!page) throw new Error(`no page ${index}`)
  return page
}

function placed(draft: DashboardDraft, breakpoint: DashboardBreakpoint, id: string): SectionPos {
  const found = pageOf(draft).layouts[breakpoint]?.sections.find((section) => section.id === id)
  if (!found) throw new Error(`no section ${id} on ${breakpoint}`)
  return found
}

const problems = (draft: DashboardDraft): readonly string[] =>
  DashboardContentSchema.safeParse(draft.content).error?.issues.map((issue) => issue.message) ?? []

const move = (
  breakpoint: DashboardBreakpoint,
  id: string,
  sectionId: string,
  x: number,
  y: number,
): DraftAction => ({
  type: 'move',
  breakpoint,
  target: { kind: 'widget', id, sectionId },
  to: { x, y },
})

const desktopOnly = (desktop: PageLayout = DESKTOP): DashboardContent => ({
  ...HOME,
  pages: [{ ...HOME_PAGE, layouts: { desktop } }],
})

describe('moving and resizing', () => {
  it('moves a widget inside its section, on the edited breakpoint only', () => {
    const draft = play(start(), move('desktop', 'tilelamp', 'hallway1', 3, 0))
    expect(placed(draft, 'desktop', 'hallway1').widgets).toEqual([at('tilelamp', 3, 0, 2, 1)])
    expect(pageOf(draft).layouts.phone).toEqual(PHONE)
    expect(isDirty(draft)).toBe(true)
  })

  it('moves a widget to another section: it lands where it was dropped and goes in every layout', () => {
    const draft = play(start(), move('desktop', 'tilelamp', 'kitchen1', 0, 0))
    expect(placed(draft, 'desktop', 'kitchen1').widgets).toEqual(
      expect.arrayContaining([at('tilelamp', 0, 0, 2, 1), at('tileoven', 0, 1, 2, 1)]),
    )
    expect(placed(draft, 'desktop', 'hallway1').widgets).toEqual([])
    expect(placed(draft, 'phone', 'kitchen1').widgets.map((item) => item.id)).toContain('tilelamp')
    expect(pageOf(draft).sections.map((s) => s.widgets.map((w) => w.id))).toEqual([
      ['tileoven', 'camkitch', 'tilelamp'],
      [],
    ])
    expect(problems(draft)).toEqual([])
  })

  it('a widget from another section does not pass the one it is dropped above', () => {
    const content = desktopOnly({
      sections: [
        pos('kitchen1', 0, 0, 4, at('tileoven', 0, 0, 2, 1), at('camkitch', 0, 1, 4, 1)),
        pos('hallway1', 4, 0, 6, at('tilelamp', 0, 0, 2, 1)),
      ],
    })
    const draft = play(start(content), move('desktop', 'tilelamp', 'kitchen1', 0, 1))
    expect(placed(draft, 'desktop', 'kitchen1').widgets).toEqual(
      expect.arrayContaining([at('tilelamp', 0, 1, 2, 1), at('camkitch', 0, 2, 4, 1)]),
    )
  })

  it('closes the room a widget leaves in its section', () => {
    const draft = play(start(), move('phone', 'tileoven', 'hallway1', 0, 1))
    expect(placed(draft, 'phone', 'kitchen1').widgets).toEqual([at('camkitch', 0, 0, 4, 2)])
  })

  it('stores a breakpoint nobody had edited when it is', () => {
    const draft = play(start(), move('tablet', 'tilelamp', 'hallway1', 2, 0))
    expect(placed(draft, 'tablet', 'hallway1').widgets).toEqual([at('tilelamp', 2, 0, 2, 1)])
    expect(problems(draft)).toEqual([])
  })

  it('resizes a widget', () => {
    const draft = play(start(), {
      type: 'resize',
      breakpoint: 'desktop',
      target: { kind: 'widget', id: 'tilelamp' },
      rect: { x: 0, y: 0, w: 4, h: 2 },
    })
    expect(placed(draft, 'desktop', 'hallway1').widgets).toEqual([at('tilelamp', 0, 0, 4, 2)])
  })

  it('moves a section, and narrows one with its widgets kept inside', () => {
    const section = { kind: 'section', id: 'kitchen1' } as const
    const moved = play(start(), {
      type: 'move',
      breakpoint: 'desktop',
      target: section,
      to: { x: 6, y: 0 },
    })
    expect(placed(moved, 'desktop', 'kitchen1')).toMatchObject({ x: 6, y: 0 })
    expect(placed(moved, 'desktop', 'hallway1')).toMatchObject({ x: 6, y: 3 })

    const narrow = play(start(), {
      type: 'resize',
      breakpoint: 'desktop',
      target: section,
      rect: { x: 0, y: 0, w: 3, h: 9 },
    })
    expect(placed(narrow, 'desktop', 'kitchen1')).toMatchObject({ x: 0, y: 0, w: 3 })
    expect(problems(narrow)).toEqual([])
  })
})

describe('resizing a section from its top', () => {
  it('moves only its sides: the section above stays above', () => {
    const draft = play(start(), {
      type: 'resize',
      breakpoint: 'phone',
      target: { kind: 'section', id: 'hallway1' },
      rect: { x: 1, y: 0, w: 3, h: 5 },
    })
    expect(placed(draft, 'phone', 'kitchen1').y).toBe(0)
    expect(placed(draft, 'phone', 'hallway1')).toMatchObject({ x: 1, y: 4, w: 3 })
  })
})

describe('widgets, sections and pages', () => {
  const fresh = widget('tilenew1', 'device-tile', [4])

  it('adds a widget to every stored layout with its size, and stores no other', () => {
    const draft = play(start(), {
      type: 'add-widget',
      sectionId: 'hallway1',
      widget: fresh,
      size: { w: 3, h: 2 },
    })
    expect(placed(draft, 'desktop', 'hallway1').widgets).toContainEqual(at('tilenew1', 2, 0, 3, 2))
    expect(placed(draft, 'phone', 'hallway1').widgets).toContainEqual(at('tilenew1', 0, 1, 3, 2))
    expect(pageOf(draft).layouts.tablet).toBeUndefined()
    expect(problems(draft)).toEqual([])
  })

  it('copies a widget beside the original, with the size it has in each layout', () => {
    // Held in variables: a literal with a key the types do not name would not compile.
    const pinned = { ...at('camkitch', 2, 0, 4, 3), pinned: true }
    const badged = { ...CAMERA, badge: 'new' }
    const kitchen = { id: 'kitchen1', title: 'Kitchen', widgets: [badged] }
    const content: DashboardContent = {
      title: '',
      pages: [
        {
          ...HOME_PAGE,
          sections: [kitchen],
          layouts: {
            desktop: { sections: [pos('kitchen1', 0, 0, 6, pinned)] },
            phone: { sections: [pos('kitchen1', 0, 0, 4, at('camkitch', 0, 0, 4, 2))] },
          },
        },
      ],
    }
    const draft = play(start(content), {
      type: 'copy-widget',
      widgetId: 'camkitch',
      copyId: 'camcopy1',
    })
    expect(pageOf(draft).sections[0]?.widgets).toEqual([badged, { ...badged, id: 'camcopy1' }])
    expect(placed(draft, 'desktop', 'kitchen1').widgets).toEqual([
      pinned,
      { ...pinned, id: 'camcopy1', x: 0, y: 3 },
    ])
    expect(placed(draft, 'phone', 'kitchen1').widgets[1]).toEqual(at('camcopy1', 0, 2, 4, 2))
  })

  it('deletes a widget from every layout', () => {
    const draft = play(start(), { type: 'delete-widget', widgetId: 'tilelamp' })
    expect(placed(draft, 'desktop', 'hallway1').widgets).toEqual([])
    expect(placed(draft, 'phone', 'hallway1').widgets).toEqual([])
    expect(problems(draft)).toEqual([])
  })

  it('adds a section with its widgets at their sizes, then a page', () => {
    const draft = play(
      start(),
      {
        type: 'add-section',
        pageId: 'pagehome',
        section: { id: 'bedroom1', title: 'Bedroom', widgets: [fresh] },
        sizes: new Map([['tilenew1', { w: 4, h: 2 }]]),
      },
      {
        type: 'add-page',
        breakpoint: 'phone',
        page: { id: 'pageaway', title: 'Away' },
      },
    )
    expect(placed(draft, 'phone', 'bedroom1').widgets).toEqual([at('tilenew1', 0, 0, 4, 2)])
    expect(pageOf(draft, 1)).toEqual({
      id: 'pageaway',
      title: 'Away',
      sections: [],
      layouts: { phone: { sections: [] } },
    })
    expect(problems(draft)).toEqual([])
  })

  it('a widget dropped at a place lands there on that size, and goes where it fits on the others', () => {
    const draft = play(start(), {
      type: 'add-widget',
      sectionId: 'kitchen1',
      widget: fresh,
      size: { w: 2, h: 1 },
      at: { breakpoint: 'desktop', to: { x: 0, y: 0 } },
    })
    expect(placed(draft, 'desktop', 'kitchen1').widgets).toEqual(
      expect.arrayContaining([at('tilenew1', 0, 0, 2, 1), at('tileoven', 0, 1, 2, 1)]),
    )
    // The gap above the phone's camera is the first free place.
    expect(placed(draft, 'phone', 'kitchen1').widgets).toContainEqual(at('tilenew1', 0, 1, 2, 1))
    expect(problems(draft)).toEqual([])
  })

  it('a new section takes half of a wide page, beside the last one, and all of a phone', () => {
    const add = (content: DashboardContent): DashboardDraft =>
      play(start(content), {
        type: 'add-section',
        pageId: 'pagehome',
        section: { id: 'bedroom1', title: 'Bedroom', widgets: [] },
      })
    const oneSection: DashboardContent = {
      ...HOME,
      pages: [
        {
          ...HOME_PAGE,
          sections: HOME_PAGE.sections.slice(0, 1),
          layouts: { desktop: { sections: [pos('kitchen1', 0, 0, 6)] } },
        },
      ],
    }
    expect(placed(add(oneSection), 'desktop', 'bedroom1')).toMatchObject({ x: 6, y: 0, w: 6 })
    expect(placed(add(HOME), 'phone', 'bedroom1')).toMatchObject({ x: 0, w: 4 })
  })

  it('deletes a section with its widgets from every layout', () => {
    const draft = play(start(), { type: 'delete-section', sectionId: 'kitchen1' })
    expect(pageOf(draft).sections.map(({ id }) => id)).toEqual(['hallway1'])
    expect(pageOf(draft).layouts.desktop?.sections.map(({ id }) => id)).toEqual(['hallway1'])
    expect(placed(draft, 'phone', 'hallway1')).toMatchObject({ x: 0, y: 0 })
    expect(problems(draft)).toEqual([])
  })

  it('deletes a page, but never the last one', () => {
    const two = play(start(), {
      type: 'add-page',
      breakpoint: 'phone',
      page: { id: 'pageaway', title: 'Away' },
    })
    const one = play(two, { type: 'delete-page', pageId: 'pagehome' })
    expect(one.content.pages.map(({ id }) => id)).toEqual(['pageaway'])
    expect(draftReducer(one, { type: 'delete-page', pageId: 'pageaway' })).toBe(one)
  })

  it('sets the icon of the dashboard, a page and a section, and takes one off', () => {
    const section = { kind: 'section', id: 'hallway1' } as const
    const draft = play(
      start(),
      { type: 'set-icon', target: { kind: 'dashboard' }, icon: 'house' },
      { type: 'set-icon', target: { kind: 'page', id: 'pagehome' }, icon: 'sun' },
      { type: 'set-icon', target: section, icon: 'sofa' },
    )
    expect(draft.content.icon).toBe('house')
    expect(pageOf(draft).icon).toBe('sun')
    expect(pageOf(draft).sections[1]?.icon).toBe('sofa')
    const without = play(draft, { type: 'set-icon', target: section, icon: null })
    expect(pageOf(without).sections[1]?.icon).toBeUndefined()
    expect(problems(without)).toEqual([])
  })

  it('renames the dashboard, a page and a section', () => {
    const draft = play(
      start(),
      { type: 'rename', target: { kind: 'dashboard' }, title: 'A' },
      { type: 'rename', target: { kind: 'page', id: 'pagehome' }, title: 'B' },
      { type: 'rename', target: { kind: 'section', id: 'hallway1' }, title: 'C' },
    )
    expect(draft.content.title).toBe('A')
    expect(pageOf(draft).title).toBe('B')
    expect(pageOf(draft).sections.map((section) => section.title)).toEqual(['Kitchen', 'C'])
  })

  it('takes off the taps that open a page with the page', () => {
    const tap = { kind: 'page', pageId: 'pageaway' } as const
    const dressed: DraftAction = {
      type: 'configure',
      widgetId: 'camkitch',
      config: {},
      options: { look: { title: 'hidden' }, tap },
    }
    const page = { id: 'pageaway', title: 'Away' }
    const two = play(start(), { type: 'add-page', page, breakpoint: 'phone' }, dressed)
    const camera = (draft: DashboardDraft) =>
      pageOf(draft).sections[0]?.widgets.find(({ id }) => id === 'camkitch')
    expect(camera(two)?.tap).toEqual(tap)
    const one = play(two, { type: 'delete-page', pageId: 'pageaway' })
    expect(camera(one)).toEqual({ ...CAMERA, config: {}, look: { title: 'hidden' } })
    expect(problems(one)).toEqual([])
  })

  it('replaces the options of a widget whole, and leaves them when none are given', () => {
    const camera = (draft: DashboardDraft) =>
      pageOf(draft).sections[0]?.widgets.find(({ id }) => id === 'camkitch')
    const set = (options?: WidgetOptions): DraftAction => ({
      type: 'configure',
      widgetId: 'camkitch',
      config: {},
      ...(options && { options }),
    })
    const hidden = play(start(), set({ look: { title: 'hidden' }, tap: { kind: 'none' } }))
    expect(camera(play(hidden, set()))).toMatchObject({ look: { title: 'hidden' } })
    expect(camera(play(hidden, set({ tap: { kind: 'none' } })))).not.toHaveProperty('look')
    const onPhones = play(start(), set({ visible: { screens: ['phone'] } }))
    expect(camera(onPhones)).toMatchObject({ visible: { screens: ['phone'] } })
    expect(camera(play(onPhones, set({})))).not.toHaveProperty('visible')
  })

  it('configures a widget, its devices only when given', () => {
    const configure = (devices?: readonly number[]): DashboardDraft =>
      play(start(), {
        type: 'configure',
        widgetId: 'camkitch',
        config: { fit: 'contain' },
        ...(devices && { devices }),
      })
    const camera = (draft: DashboardDraft) => pageOf(draft).sections[0]?.widgets[1]
    expect(camera(configure())).toEqual({ ...CAMERA, config: { fit: 'contain' } })
    expect(camera(configure([7]))?.devices).toEqual([7])
  })

  it('makes a widget another one in its place', () => {
    const before = start()
    const next = play(before, {
      type: 'configure',
      widgetId: 'camkitch',
      config: {},
      becomes: 'device-tile',
      options: { look: { style: 'simple' } },
      sizes: [{ w: 4, h: 1 }],
    })
    const [section] = pageOf(next).sections
    expect(section?.widgets[1]).toEqual({
      ...CAMERA,
      widgetId: 'device-tile',
      config: {},
      look: { style: 'simple' },
    })
    const item = pageOf(next).layouts.desktop?.sections[0]?.widgets.find(
      ({ id }) => id === 'camkitch',
    )
    expect(item).toMatchObject({ x: 2, y: 0, w: 4, h: 1 })
    expect(problems(next)).toEqual([])
  })

  it('an action naming what is not there changes nothing', () => {
    const draft = start()
    expect(draftReducer(draft, { type: 'delete-widget', widgetId: 'gonegone' })).toBe(draft)
    expect(draftReducer(draft, move('desktop', 'tilelamp', 'gonegone', 0, 0))).toBe(draft)
  })
})

describe('isDirty', () => {
  it('is false when nothing changed', () => {
    expect(isDirty(start())).toBe(false)
  })

  it.each<readonly [string, readonly DraftAction[]]>([
    [
      'a move in its section',
      [
        move('desktop', 'tilelamp', 'hallway1', 3, 0),
        move('desktop', 'tilelamp', 'hallway1', 0, 0),
      ],
    ],
    [
      'a move to another section, the gap on the phone included',
      [
        move('desktop', 'tileoven', 'hallway1', 4, 0),
        move('desktop', 'tileoven', 'kitchen1', 0, 0),
      ],
    ],
    [
      'a move on a breakpoint nobody had edited',
      [move('tablet', 'tilelamp', 'hallway1', 3, 0), move('tablet', 'tilelamp', 'hallway1', 0, 0)],
    ],
    [
      'a widget added then deleted',
      [
        {
          type: 'add-widget',
          sectionId: 'kitchen1',
          widget: widget('tilenew1', 'device-tile', [4]),
          size: { w: 2, h: 1 },
        },
        { type: 'delete-widget', widgetId: 'tilenew1' },
      ],
    ],
    [
      'a rename',
      [
        { type: 'rename', target: { kind: 'dashboard' }, title: 'Other' },
        { type: 'rename', target: { kind: 'dashboard' }, title: HOME.title },
      ],
    ],
    [
      'a setting, its keys in another order',
      [
        { type: 'configure', widgetId: 'camkitch', config: { fit: 'contain' } },
        { type: 'configure', widgetId: 'camkitch', config: { muted: true, fit: 'cover' } },
      ],
    ],
  ])('is false again once undone by hand: %s', (_name, [change, undo]) => {
    if (!change || !undo) throw new Error('the case has two actions')
    const changed = play(start(), change)
    expect(isDirty(changed)).toBe(true)
    expect(isDirty(play(changed, undo))).toBe(false)
  })

  it('a layout arranged and put back counts as untouched: it gets its gap back after an undone add', () => {
    const draft = play(
      start(),
      move('phone', 'tilelamp', 'hallway1', 2, 0),
      move('phone', 'tilelamp', 'hallway1', 0, 0),
      {
        type: 'add-widget',
        sectionId: 'kitchen1',
        widget: widget('tilenew1', 'device-tile', [4]),
        size: { w: 2, h: 1 },
      },
      { type: 'delete-widget', widgetId: 'tilenew1' },
    )
    expect(pageOf(draft).layouts.phone).toEqual(PHONE)
    expect(isDirty(draft)).toBe(false)
  })

  it('undoing one change keeps another made on a different breakpoint', () => {
    const draft = play(
      start(),
      move('phone', 'tilelamp', 'hallway1', 2, 0),
      move('desktop', 'tilelamp', 'kitchen1', 0, 5),
      move('desktop', 'tilelamp', 'hallway1', 0, 0),
    )
    expect(isDirty(draft)).toBe(true)
    // It came back at the first free place: the phone was arranged by hand, so it is not put back.
    expect(pageOf(draft).layouts.desktop).toEqual(DESKTOP)
    expect(pageOf(draft).layouts.phone).not.toEqual(PHONE)
  })
})

describe('after a save', () => {
  const rename = (title: string): DraftAction => ({
    type: 'rename',
    target: { kind: 'dashboard' },
    title,
  })

  it('is clean at the new revision, and keeps what was edited while saving', () => {
    const sent = play(start(), rename('Sent'))
    const answer = saved(sent.content, 2)
    const idle = play(sent, { type: 'saved', dashboard: answer })
    expect([idle.revision, isDirty(idle)]).toEqual([2, false])

    const busy = play(sent, rename('Later'), { type: 'saved', dashboard: answer })
    expect([busy.revision, busy.content.title, isDirty(busy)]).toEqual([2, 'Later', true])
  })

  const theirs = saved(
    { ...HOME, title: 'Theirs', pages: [{ ...HOME_PAGE, layouts: { desktop: DESKTOP } }] },
    5,
  )

  it('"keep mine" keeps the content and takes the current revision', () => {
    const mine = play(start(), rename('Mine'))
    const kept = play(mine, { type: 'keep-mine', current: theirs })
    expect([kept.revision, kept.content, isDirty(kept)]).toEqual([5, mine.content, true])
  })

  it('"keep mine" does not let a later edit bring a layout of theirs back', () => {
    const other = saved(
      {
        ...HOME,
        pages: [
          {
            ...HOME_PAGE,
            layouts: {
              desktop: DESKTOP,
              phone: {
                sections: [
                  pos('hallway1', 0, 0, 4, at('tilelamp', 0, 0, 4, 1)),
                  pos('kitchen1', 0, 1, 4, at('tileoven', 0, 0, 4, 1), at('camkitch', 0, 1, 4, 2)),
                ],
              },
            },
          },
        ],
      },
      5,
    )
    const kept = play(
      start(),
      { type: 'keep-mine', current: other },
      move('desktop', 'tilelamp', 'hallway1', 3, 0),
    )
    expect(pageOf(kept).layouts.phone).toEqual(PHONE)
  })

  it('"keep mine" keeps its layout of a breakpoint this version does not know, too', () => {
    const wallOf = (y: number): DashboardContent => {
      const layouts = { desktop: DESKTOP, wall: { sections: [pos('hallway1', 0, y, 9)] } }
      const sections = HOME_PAGE.sections.map((s) => ({ ...s, widgets: [] }))
      return { ...HOME, pages: [{ ...HOME_PAGE, sections, layouts }] }
    }
    const kept = play(
      start(wallOf(0)),
      { type: 'keep-mine', current: saved(wallOf(3), 5) },
      { type: 'rename', target: { kind: 'section', id: 'hallway1' }, title: 'Entrance' },
    )
    expect(pageOf(kept).layouts).toEqual(wallOf(0).pages[0]?.layouts)
  })

  it('"reload" replaces the draft with the current one', () => {
    const draft = play(start(), rename('Mine'), { type: 'reload', dashboard: theirs })
    expect(draft).toEqual(draftOf(theirs))
  })

  it('an answer about another dashboard is not for this draft', () => {
    const draft = play(start(), rename('Mine'))
    const stray = { ...theirs, id: 'dash2' }
    expect(draftReducer(draft, { type: 'saved', dashboard: stray })).toBe(draft)
    expect(draftReducer(draft, { type: 'keep-mine', current: stray })).toBe(draft)
  })
})
