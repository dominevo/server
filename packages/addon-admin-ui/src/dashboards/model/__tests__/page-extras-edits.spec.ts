/**
 * What the editor changes of a page beside its sections (planning#1697): its background, its quick
 * chips, and the second value of a tile. What this version does not know of any of them stays.
 */
import {
  DASHBOARD_BOUNDS,
  type DashboardChip,
  DashboardContentSchema,
  type DashboardPage,
  type DashboardWidget,
} from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { HOME } from '../../__fixtures__/documents'
import { type DashboardDraft, type DraftAction, draftOf, draftReducer, isDirty } from '../draft'

const start = (): DashboardDraft => draftOf({ id: 'dash1', revision: 1, content: HOME })
const play = (draft: DashboardDraft, ...actions: DraftAction[]): DashboardDraft =>
  actions.reduce(draftReducer, draft)

function page(draft: DashboardDraft): DashboardPage {
  const [first] = draft.content.pages
  if (!first) throw new Error('no page')
  return first
}
const pageId = page(start()).id
function tile(draft: DashboardDraft): DashboardWidget {
  const found = page(draft)
    .sections.flatMap(({ widgets }) => widgets)
    .find(({ widgetId }) => widgetId === 'device-tile')
  if (!found) throw new Error('the fixture has no device tile')
  return found
}
const legal = (draft: DashboardDraft): boolean =>
  DashboardContentSchema.safeParse(draft.content).success

const chip = (n: number, over: object = {}): DashboardChip => ({
  id: `chipchip${String(n).padStart(3, '0')}`,
  source: 'device',
  devices: [n],
  ...over,
})

describe('the background of a page', () => {
  it('is set, changed and taken off, and makes the draft dirty', () => {
    const set = play(start(), { type: 'set-background', pageId, background: 'dusk' })
    expect(page(set).background).toBe('dusk')
    expect(isDirty(set)).toBe(true)
    expect(legal(set)).toBe(true)
    const off = play(set, { type: 'set-background', pageId, background: null })
    expect('background' in page(off)).toBe(false)
    expect(isDirty(off)).toBe(false)
  })

  it('leaves another page as it is', () => {
    const other = play(start(), {
      type: 'set-background',
      pageId: 'nosuchpage',
      background: 'mist',
    })
    expect(other.content).toBe(start().content)
  })
})

describe('the quick chips of a page', () => {
  it('are stored in the order given, with what this version does not know of one', () => {
    const later = chip(2, { source: 'weather', forecast: 'tomorrow' })
    const set = play(start(), { type: 'set-chips', pageId, chips: [later, chip(1)] })
    expect(page(set).chips).toEqual([later, chip(1)])
    expect(isDirty(set)).toBe(true)
    expect(legal(set)).toBe(true)
  })

  it('are taken off the page when none is left', () => {
    const set = play(
      start(),
      { type: 'set-chips', pageId, chips: [chip(1)] },
      { type: 'set-chips', pageId, chips: [] },
    )
    expect('chips' in page(set)).toBe(false)
    expect(isDirty(set)).toBe(false)
  })

  it('are never more than a page holds', () => {
    const full = Array.from({ length: DASHBOARD_BOUNDS.chipsPerPage }, (_, n) => chip(n + 1))
    const set = play(start(), { type: 'set-chips', pageId, chips: full })
    const over = play(set, { type: 'set-chips', pageId, chips: [...full, chip(99)] })
    expect(page(over).chips).toHaveLength(DASHBOARD_BOUNDS.chipsPerPage)
    expect(legal(over)).toBe(true)
  })
})

describe('the second value of a tile', () => {
  const configure = (over: object): DraftAction => {
    const { id, config } = tile(start())
    return { type: 'configure', widgetId: id, config, ...over }
  }

  it('is set, kept by an edit that does not name it, and taken off', () => {
    const set = play(start(), configure({ second: { device: 7 } }))
    expect(tile(set).second).toEqual({ device: 7 })
    expect(isDirty(set)).toBe(true)
    expect(legal(set)).toBe(true)
    const kept = play(set, configure({}))
    expect(tile(kept).second).toEqual({ device: 7 })
    const off = play(kept, configure({ second: null }))
    expect('second' in tile(off)).toBe(false)
  })

  it('keeps what this version does not know of it when its device changes', () => {
    const { id, config } = tile(start())
    const stored = {
      ...start(),
      content: {
        ...HOME,
        pages: HOME.pages.map((one) => ({
          ...one,
          sections: one.sections.map((section) => ({
            ...section,
            widgets: section.widgets.map((w) =>
              w.id === id ? { ...w, second: { device: 3, unit: 'later' } } : w,
            ),
          })),
        })),
      },
    }
    const set = play(stored, { type: 'configure', widgetId: id, config, second: { device: 9 } })
    expect(tile(set).second).toEqual({ device: 9, unit: 'later' })
  })

  it('does not stay on a tile that becomes another widget', () => {
    const set = play(start(), configure({ second: { device: 7 } }))
    const camera = play(set, configure({ becomes: 'camera' }))
    const became = page(camera)
      .sections.flatMap(({ widgets }) => widgets)
      .find(({ id }) => id === tile(start()).id)
    expect(became?.widgetId).toBe('camera')
    expect(became && 'second' in became).toBe(false)
  })
})
