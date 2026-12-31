import { describe, expect, it } from 'vitest'
import { dashboardBackgroundOf } from '../schemas/dashboard-background.js'
import { chipOf, dashboardChipsOf, type DashboardChip } from '../schemas/dashboard-chips.js'
import { DASHBOARD_WIDGET_STYLES, widgetStyleOf } from '../schemas/dashboard-widget-options.js'
import {
  DASHBOARD_BOUNDS,
  type DashboardContent,
  DashboardContentSchema,
  devicesOfDashboard,
} from '../schemas/dashboard.js'

const chip = (id: string, over: Partial<DashboardChip> = {}): DashboardChip => ({
  id,
  source: 'device',
  devices: [7],
  ...over,
})

const chipId = (n: number): string => `chip${String(n).padStart(6, '0')}`

const page = (id: string, extra: object = {}, widgets: readonly object[] = []): object => ({
  id,
  title: 'Home',
  sections: [{ id: `sect${id}`, title: 'Room', widgets }],
  layouts: {
    phone: {
      sections: [
        {
          id: `sect${id}`,
          x: 0,
          y: 0,
          w: 4,
          widgets: widgets.map((w, i) => ({ id: Reflect.get(w, 'id'), x: 0, y: i, w: 1, h: 1 })),
        },
      ],
    },
  },
  ...extra,
})

const doc = (...pages: object[]): object => ({ title: 'Mine', pages })

const withChips = (...chips: object[]): object => doc(page('pageaaaa', { chips }))

const problems = (content: unknown): string[] => {
  const parsed = DashboardContentSchema.safeParse(content)
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message)
}

const parsed = (content: unknown): DashboardContent => DashboardContentSchema.parse(content)

describe('page.chips in a document', () => {
  it('is kept as it came, unknown values and keys included', () => {
    const odd = chip(chipId(1), {
      source: 'forecast',
      devices: [],
      show: 'sparkle',
      name: 'shouted',
      tap: 'explode',
    })
    const content = parsed(withChips({ ...odd, later: { kept: true } }))
    expect(content.pages[0]?.chips).toEqual([{ ...odd, later: { kept: true } }])
  })

  it('takes twenty chips a page and refuses one more', () => {
    const many = (count: number): object[] =>
      Array.from({ length: count }, (_, i) => chip(chipId(i)))
    expect(problems(withChips(...many(DASHBOARD_BOUNDS.chipsPerPage)))).toEqual([])
    expect(DASHBOARD_BOUNDS.chipsPerPage).toBe(20)
    expect(problems(withChips(...many(21)))).toEqual([
      expect.stringContaining('over the 20 chips of a page'),
    ])
  })

  it.each([
    ['a repeated id among chips', withChips(chip(chipId(1)), chip(chipId(1)))],
    ['an id a page has', withChips(chip('pageaaaa'))],
    [
      'an id a chip of another page has',
      doc(
        page('pageaaaa', { chips: [chip(chipId(1))] }),
        page('pagebbbb', { chips: [chip(chipId(1))] }),
      ),
    ],
  ])('refuses %s', (_what, content) => {
    expect(problems(content)).toEqual([expect.stringContaining('used more than once')])
  })

  it.each([
    ['no device for a device chip', { devices: [] }, 'needs one device'],
    ['two devices for a device chip', { devices: [1, 2] }, 'needs one device'],
    ['nobody for a people chip', { source: 'people', devices: [] }, 'names no device'],
    ['a device twice', { source: 'people', devices: [1, 1] }, 'more than once'],
    ['no device id', { devices: [-1] }, 'not a device id'],
    [
      'over 32 devices',
      { source: 'people', devices: Array.from({ length: 33 }, (_, i) => i) },
      'over 32',
    ],
    ['a long source', { source: 'x'.repeat(65) }, 'source over 64'],
    ['a long show', { show: 'x'.repeat(65) }, 'show over 64'],
    ['a long name', { name: 'x'.repeat(65) }, 'name over 64'],
    ['a long tap', { tap: 'x'.repeat(65) }, 'tap over 64'],
  ])('refuses %s', (_what, over, said) => {
    expect(problems(withChips(chip(chipId(1), over)))).toEqual([expect.stringContaining(said)])
  })

  it('counts chips and their devices before anything walks the document', () => {
    const huge = Array.from({ length: 30_000 }, () => ({}))
    expect(problems(withChips(...huge))).toEqual([expect.stringContaining('more pages')])
    const devices = Array.from({ length: 30_000 }, () => 1)
    expect(problems(withChips({ devices }))).toEqual([expect.stringContaining('more pages')])
  })

  it('counts chips beside the widgets: the fullest chips of every page are legal', () => {
    const devices = Array.from({ length: 32 }, (_, i) => i)
    const pages = Array.from({ length: DASHBOARD_BOUNDS.pages }, (_, p) =>
      page(`page${String(p).padStart(4, '0')}`, {
        chips: Array.from({ length: 20 }, (_, c) =>
          chip(chipId(p * 20 + c), { source: 'people', devices }),
        ),
      }),
    )
    expect(problems(doc(...pages))).toEqual([])
  })

  it('counts chips beside the entries: the fullest document of every kind is legal', () => {
    const id = (kind: string, n: number): string => `${kind}${String(n).padStart(7, '0')}`
    let widgetsLeft: number = DASHBOARD_BOUNDS.widgets
    const pages = Array.from({ length: DASHBOARD_BOUNDS.pages }, (_, p) => {
      const sections = Array.from({ length: DASHBOARD_BOUNDS.sectionsPerPage }, (_, s) => {
        const n = p * DASHBOARD_BOUNDS.sectionsPerPage + s
        const widgets =
          widgetsLeft > 0
            ? [
                {
                  id: id('w', widgetsLeft--),
                  source: 'core',
                  widgetId: 'clock',
                  devices: [],
                  config: {},
                },
              ]
            : []
        return { id: id('s', n), title: '', widgets }
      })
      const layout = {
        sections: sections.map((section) => ({
          id: section.id,
          x: 0,
          y: 0,
          w: 1,
          widgets: section.widgets.map((w) => ({ id: w.id, x: 0, y: 0, w: 1, h: 1 })),
        })),
      }
      const chips = Array.from({ length: 20 }, (_, c) => ({
        id: id('c', p * 20 + c),
        source: 'x',
        devices: [],
      }))
      return {
        id: id('p', p),
        title: '',
        sections,
        chips,
        layouts: { phone: layout, tablet: layout, desktop: layout },
      }
    })
    const content = { title: '', pages }
    expect(JSON.stringify(content).length).toBeLessThan(DASHBOARD_BOUNDS.bytes)
    expect(problems(content)).toEqual([])
  })

  it('still counts its bytes in the size of the document', () => {
    const chips = Array.from({ length: 20 }, (_, i) => ({
      ...chip(chipId(i)),
      later: 'x'.repeat(20_000),
    }))
    expect(problems(withChips(...chips))).toEqual([expect.stringContaining('bytes')])
  })
})

describe('the chips a page draws', () => {
  it('reads an unknown show, name and tap as absent', () => {
    const odd = chip(chipId(1), { show: 'sparkle', name: 'shouted', tap: 'explode' })
    expect(chipOf(odd)).toEqual({
      id: chipId(1),
      source: 'device',
      devices: [7],
      show: 'state',
      nameHidden: false,
      tap: 'details',
    })
  })

  it('reads what it knows', () => {
    const full = chip(chipId(1), { show: 'battery', name: 'hidden', tap: 'action' })
    expect(chipOf(full)).toMatchObject({ show: 'battery', nameHidden: true, tap: 'action' })
  })

  it('runs no action of a people chip', () => {
    const people = chip(chipId(1), { source: 'people', devices: [1, 2], tap: 'action' })
    expect(chipOf(people)?.tap).toBe('details')
  })

  it('leaves out a chip of an unknown source, in the order of the others', () => {
    const chips = [chip(chipId(1)), chip(chipId(2), { source: 'forecast' }), chip(chipId(3))]
    expect(dashboardChipsOf({ chips }).map((c) => c.id)).toEqual([chipId(1), chipId(3)])
    expect(dashboardChipsOf({})).toEqual([])
  })
})

describe('what a chip opens', () => {
  const opened = (...chips: object[]): unknown => [
    ...devicesOfDashboard(parsed(withChips(...chips))),
  ]
  const view = { level: 'view', camera: false, chart: false }
  const command = { level: 'command', camera: false, chart: false }

  it('command with tap action, view otherwise', () => {
    expect(
      opened(
        chip(chipId(1), { tap: 'action' }),
        chip(chipId(2), { devices: [8], tap: 'details' }),
        chip(chipId(3), { devices: [9] }),
        chip(chipId(4), { devices: [10], tap: 'explode' }),
      ),
    ).toEqual([
      [7, command],
      [8, view],
      [9, view],
      [10, view],
    ])
  })

  it('never more than view for people and for a source it does not know', () => {
    expect(
      opened(
        chip(chipId(1), { source: 'people', devices: [1], tap: 'action' }),
        chip(chipId(2), { source: 'forecast', devices: [2], tap: 'action' }),
      ),
    ).toEqual([
      [1, view],
      [2, view],
    ])
  })

  it('keeps the most that a widget or a chip opens', () => {
    const camera = { id: 'widgaaaa', source: 'core', widgetId: 'camera', devices: [7], config: {} }
    const content = parsed(
      doc(page('pageaaaa', { chips: [chip(chipId(1), { tap: 'action' })] }, [camera])),
    )
    expect(devicesOfDashboard(content).get(7)).toEqual({
      level: 'command',
      camera: true,
      chart: false,
    })
  })
})

describe('page.background', () => {
  it('reads a preset, keeps an unknown name and reads it as absent', () => {
    for (const background of ['mist', 'hologram']) {
      const content = parsed(doc(page('pageaaaa', { background })))
      expect(content.pages[0]?.background).toBe(background)
    }
    expect(dashboardBackgroundOf({ background: 'mist' })).toBe('mist')
    expect(dashboardBackgroundOf({ background: 'hologram' })).toBeNull()
    expect(dashboardBackgroundOf({})).toBeNull()
  })

  it('refuses a name over 64 characters', () => {
    const content = doc(page('pageaaaa', { background: 'x'.repeat(65) }))
    expect(problems(content)).toEqual([expect.stringContaining('background over 64')])
  })
})

describe('the remote style', () => {
  it('is a style this version knows', () => {
    expect(DASHBOARD_WIDGET_STYLES).toContain('remote')
    expect(widgetStyleOf({ style: 'remote' })).toBe('remote')
  })
})
