/** What becomes of the size of a widget when its style, or the page, leaves it less room. */
import {
  type DashboardContent,
  DashboardContentSchema,
  type DashboardWidget,
} from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { at, pos, widget } from '../../__fixtures__/documents'
import { layoutFor } from '../derive'
import { type DashboardDraft, type DraftAction, draftOf, draftReducer, isDirty } from '../draft'
import type { GridSize } from '../layout'

const LAMP: DashboardWidget = {
  ...widget('tilelamp', 'device-tile', [1]),
  look: { style: 'control' },
}
const OVEN = widget('tileoven', 'device-tile', [2])
const SIMPLE: readonly GridSize[] = [1, 2, 3, 4].map((w) => ({ w, h: 1 }))

const HOME: DashboardContent = {
  title: 'Home',
  pages: [
    {
      id: 'pagehome',
      title: 'Home',
      sections: [{ id: 'kitchen1', title: 'Kitchen', widgets: [LAMP, OVEN] }],
      layouts: {
        desktop: {
          sections: [
            pos('kitchen1', 0, 0, 6, at('tilelamp', 0, 0, 4, 2), at('tileoven', 0, 2, 2, 1)),
          ],
        },
        phone: {
          sections: [
            pos('kitchen1', 0, 0, 4, at('tilelamp', 2, 0, 2, 3), at('tileoven', 0, 0, 2, 1)),
          ],
        },
      },
    },
  ],
}

const start = (): DashboardDraft => draftOf({ id: 'dash1', revision: 1, content: HOME })
const restyled = (style: string, sizes?: readonly GridSize[]): DraftAction => ({
  type: 'configure',
  widgetId: 'tilelamp',
  config: {},
  options: { look: { style }, tap: undefined, visible: undefined },
  ...(sizes && { sizes }),
})
const itemsOn = (draft: DashboardDraft, breakpoint: 'phone' | 'desktop') =>
  draft.content.pages[0]?.layouts[breakpoint]?.sections[0]?.widgets

describe('another style', () => {
  it('refits the widget in every stored layout, each from its own size', () => {
    const draft = draftReducer(start(), restyled('simple', SIMPLE))
    expect(itemsOn(draft, 'desktop')).toEqual([
      at('tilelamp', 0, 0, 4, 1),
      at('tileoven', 0, 1, 2, 1),
    ])
    expect(itemsOn(draft, 'phone')).toEqual([
      at('tilelamp', 2, 0, 2, 1),
      at('tileoven', 0, 0, 2, 1),
    ])
    expect(DashboardContentSchema.safeParse(draft.content).success).toBe(true)
  })

  it('keeps the size where the style has it, and everything without sizes', () => {
    const same = draftReducer(
      start(),
      restyled('control', [
        { w: 4, h: 2 },
        { w: 2, h: 3 },
      ]),
    )
    expect(same.content.pages[0]?.layouts).toEqual(HOME.pages[0]?.layouts)
    expect(isDirty(same)).toBe(false)
    const unread = draftReducer(start(), restyled('simple'))
    expect(unread.content.pages[0]?.layouts).toEqual(HOME.pages[0]?.layouts)
  })

  it('moves a widget left when its new size is too wide for its place', () => {
    const wide = draftReducer(start(), restyled('control', [{ w: 4, h: 1 }]))
    expect(itemsOn(wide, 'phone')?.[0]).toEqual(at('tilelamp', 0, 0, 4, 1))
  })

  it('is not undone by a later edit of something else', () => {
    const draft = draftReducer(start(), restyled('simple', SIMPLE))
    const later = draftReducer(draft, { type: 'configure', widgetId: 'tileoven', config: { a: 1 } })
    expect(itemsOn(later, 'phone')?.[0]).toEqual(at('tilelamp', 2, 0, 2, 1))
  })
})

describe('a phone worked out from the desktop', () => {
  const phoneOf = (look: DashboardWidget['look'], w: number, h: number) =>
    layoutFor(
      {
        id: 'pagehome',
        title: '',
        sections: [{ id: 'kitchen1', title: '', widgets: [{ ...LAMP, look }] }],
        layouts: { desktop: { sections: [pos('kitchen1', 0, 0, 8, at('tilelamp', 0, 0, w, h))] } },
      },
      'phone',
    ).layout.sections[0]?.widgets[0]

  it('gives a narrowed widget a size of its style', () => {
    expect(phoneOf({ style: 'simple' }, 6, 2)).toMatchObject({ w: 4, h: 1 })
    expect(phoneOf({ style: 'control' }, 6, 4)).toMatchObject({ w: 4, h: 3 })
  })

  it('keeps the height of one without a style, and any size that needs no narrowing', () => {
    expect(phoneOf(undefined, 6, 2)).toMatchObject({ w: 4, h: 2 })
    expect(phoneOf({ style: 'hologram' }, 6, 2)).toMatchObject({ w: 4, h: 2 })
    expect(phoneOf({ style: 'simple' }, 3, 2)).toMatchObject({ w: 3, h: 2 })
  })
})
