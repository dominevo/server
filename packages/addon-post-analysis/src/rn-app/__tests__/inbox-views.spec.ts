// @vitest-environment jsdom
/** The History screen itself: the views, the filter button, one player at a time (planning#1600). */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  stored: new Map<string, string>(),
  frameActive: true,
  /** The newest entry carries words alone. */
  plain: false,
  actions: new Map<string, { readonly label: string; readonly onPress: () => void }>(),
  menu: null as readonly { readonly id: string }[] | null,
}))
interface Pressed {
  readonly label?: string
  readonly active?: boolean
  readonly onPress?: () => void
}
vi.mock('@dominevo/viewer-kit', async () => {
  const button = (p: Pressed): React.JSX.Element =>
    React.createElement('button', { 'data-active': String(p.active), onClick: p.onPress }, p.label)
  const nothing = (): null => null
  return {
    Icon: (await import('./host-stubs/kit-icon.js')).Icon,
    FilterChip: button,
    ActionSheet: (p: { readonly actions: readonly { readonly id: string }[] }) => {
      state.menu = p.actions
      return null
    },
    ErrorState: nothing,
    EmptyState: nothing,
    SheetIconButton: nothing,
    SegmentedControl: nothing,
    TextField: nothing,
    SaveDiscardBar: nothing,
    Button: button,
    ActionButton: button,
    SwatchGrid: nothing,
    SearchField: nothing,
    SkeletonBox: nothing,
    TextInput: nothing,
    MediaViewer: nothing,
    KitScreenScroll: nothing,
    ScreenToolbar: (p: {
      readonly actions: readonly {
        readonly id: string
        readonly label: string
        readonly onPress: () => void
      }[]
    }) => {
      state.actions = new Map(p.actions.map((a) => [a.id, a]))
      return null
    },
    useKitBottomInset: () => 0,
    kitScrollBottomPadding: () => 0,
    useKitTheme: () => ({ colors: {} }),
    useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
    useKitStorage: () => storage,
    useKitFrameActive: () => state.frameActive,
    useCapClient: () => client,
    useHubUrl: () => (path: string) => path,
    useAuthHeaders: () => () => undefined,
    useConfirm: () => async () => true,
    useNotice: () => () => undefined,
  }
})
vi.mock('../InboxDetail.js', () => ({ InboxDetailSheet: () => null }))
vi.mock('../SheetFrame.js', () => ({
  SheetFrame: (p: { readonly children: React.ReactNode }) => p.children,
}))

const storage = {
  ready: true,
  getItem: async (key: string) => state.stored.get(key) ?? null,
  setItem: async (key: string, value: string) => void state.stored.set(key, value),
  removeItem: async () => undefined,
}
const clip = (id: string, at: number): unknown => ({
  id,
  at,
  title: `Title ${id}`,
  body: 'Body',
  kind: 'k',
  read: true,
  thumbnail: `artifact:${id}`,
  media: [{ kind: 'clip', ref: `artifact:${id}` }],
})
const asked: unknown[] = []
const answer = async (cap: string, method: string, input: unknown): Promise<unknown> => {
  if (method === 'getOwnHistory') {
    asked.push(input)
    const now = Date.now()
    const first = state.plain
      ? { id: 'a', at: now, title: 'Leak', body: 'Body', kind: 'k', read: true, ruleName: 'Water' }
      : clip('a', now)
    return { unchanged: false, revision: 'r', entries: [first, clip('b', now - 1)] }
  }
  if (method === 'getOwnUnread') return { total: 0, groups: [] }
  if (cap === 'addons') {
    const id = /"artifactId":"(\w+)"/.exec(JSON.stringify(input))?.[1]
    return {
      artifact: {
        id,
        kind: 'x',
        mediaType: 'video',
        mime: 'video/mp4',
        sizeBytes: 1,
        createdAt: 1,
        capturedAt: 1,
        deviceId: null,
        downloadPath: `/a/${id}`,
      },
    }
  }
  return []
}
const client = { query: answer, mutate: answer }

import { InboxTab } from '../InboxTab.js'
import { RETURN_AFTER_MS } from '../use-refresh-on-return.js'
import { lastList } from './host-stubs/react-native.js'

let host: HTMLElement
let root: Root
const draw = (): Promise<void> =>
  act(async () => {
    root.render(React.createElement(InboxTab, { cameras: [], initialRef: null, isAdmin: false }))
    await new Promise((done) => setTimeout(done, 0))
  })
const press = (id: string): Promise<void> => act(async () => state.actions.get(id)?.onPress())
const click = (selector: string, nth = 0): Promise<void> =>
  act(async () => host.querySelectorAll<HTMLElement>(selector)[nth]?.click())
const count = (selector: string): number => host.querySelectorAll(selector).length
const players = (): (string | null)[] =>
  [...host.querySelectorAll('video')].map((v) => v.getAttribute('data-src'))
const menuIds = (): string[] | undefined => state.menu?.map((a) => a.id)
const PLAY = '[data-testid="nc-stage-play"]'

interface ShownRule {
  readonly onViewableItemsChanged: (info: {
    readonly viewableItems: readonly { readonly item: unknown }[]
  }) => void
}
const isRules = (value: unknown): value is readonly ShownRule[] => Array.isArray(value)
/** The list says that only the rows of these entries are on screen. */
const onScreen = (ids: readonly string[]): Promise<void> =>
  act(async () => {
    const list = lastList.props
    if (list === null || !('viewabilityConfigCallbackPairs' in list)) throw new Error('no list')
    const rules = list.viewabilityConfigCallbackPairs
    if (!isRules(rules)) throw new Error('no rules')
    const rows = list.data.filter((row) => ids.includes(list.keyExtractor(row)))
    for (const rule of rules)
      rule.onViewableItemsChanged({ viewableItems: rows.map((item) => ({ item })) })
  })

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  state.stored.clear()
  state.frameActive = true
  state.menu = null
  state.plain = false
  asked.length = 0
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
})

describe('the views of the History', () => {
  it('offers each by its own button, says which is in use, and remembers the choice by name', async () => {
    await draw()
    expect(count('[data-testid="nc-stage"]')).toBe(2)
    expect(state.actions.get('view-expanded')?.label).toBe('Expanded list, in use')
    expect(state.actions.get('view-compact')?.label).toBe('Compact list')
    await press('view-compact')
    expect(count('[data-testid="nc-stage"]')).toBe(0)
    expect(count('[data-testid^="nc-inbox-card-"]')).toBe(2)
    expect(state.actions.get('view-compact')?.label).toBe('Compact list, in use')
    expect([...state.stored.values()]).toEqual(['compact'])
  })
  it.each([
    'timeline',
    'compact',
    'expanded',
  ])('opens the menu of a notification in the %s view', async (view) => {
    state.stored.set('inbox-layout', view)
    await draw()
    await click('[aria-label="Actions"]')
    expect(menuIds()).toEqual(['unread', 'delete'])
  })
})

describe('the timeline of the History', () => {
  it('is drawn by the same list: the day, a row per notification, the next page, the pull', async () => {
    state.stored.set('inbox-layout', 'timeline')
    await draw()
    expect(count('[data-testid="nc-moment-dot"]')).toBe(2)
    expect(count('[data-testid="nc-stage"]')).toBe(0)
    expect(host.textContent).toContain('Today')
    const before = asked.length
    await act(async () => lastList.props?.onRefresh?.())
    expect(asked.length).toBe(before + 1)
  })
  it('says which rule sent a notification that has no picture and no group', async () => {
    state.stored.set('inbox-layout', 'timeline')
    state.plain = true
    await draw()
    expect(count('[data-testid="nc-moment-picture"]')).toBe(1)
    expect(host.textContent).toContain('Water')
  })
  it('selects from a tap once the list is choosing', async () => {
    state.stored.set('inbox-layout', 'timeline')
    await draw()
    await press('select')
    await click('[data-testid="nc-inbox-card-b"]')
    expect(count('[data-icon="check"]')).toBe(1)
  })
})

describe('the filters behind the button in the search', () => {
  it('sends the quick filters to the hub and counts them on the button', async () => {
    await draw()
    await click('[data-testid="nc-inbox-filters"]')
    const chip = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Critical')
    await act(async () => chip?.click())
    expect(asked.at(-1)).toMatchObject({ critical: true })
    expect(host.querySelector('[data-testid="nc-inbox-filters"]')?.getAttribute('aria-label')).toBe(
      'Filters, 1 in use',
    )
  })
})

describe('a clip in the list', () => {
  it('stops when another one starts: one player at a time', async () => {
    await draw()
    expect(players()).toEqual([])
    await click(PLAY)
    expect(players()).toEqual(['/a/a'])
    await click(PLAY)
    expect(players()).toEqual(['/a/b'])
  })
  it('stops when its card leaves the screen, and does not start again when it returns', async () => {
    await draw()
    await click(PLAY)
    await onScreen(['a', 'b'])
    expect(players()).toEqual(['/a/a'])
    await onScreen(['b'])
    expect(players()).toEqual([])
    await onScreen(['a', 'b'])
    expect(players()).toEqual([])
  })
  it('stops when the app is left and when the list starts choosing', async () => {
    await draw()
    await click(PLAY)
    state.frameActive = false
    await draw()
    expect(players()).toEqual([])
    state.frameActive = true
    await draw()
    await click(PLAY)
    expect(players()).toEqual(['/a/a'])
    await press('select')
    expect(players()).toEqual([])
  })
})

describe('the bar of the History', () => {
  it('holds the views and the selection; the reload of the viewer is the only one in the menu', async () => {
    await draw()
    expect([...state.actions.keys()]).toEqual([
      'view-timeline',
      'view-compact',
      'view-expanded',
      'select',
    ])
    expect([...state.actions.values()].some((a) => 'overflow' in a)).toBe(false)
  })
  it('asks the hub again on a pull', async () => {
    await draw()
    const before = asked.length
    await act(async () => lastList.props?.onRefresh?.())
    expect(asked.length).toBe(before + 1)
  })
  it('asks again when the person comes back after a while, not after a glance elsewhere', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const leave = async (ms: number): Promise<number> => {
      state.frameActive = false
      await draw()
      const before = asked.length
      vi.setSystemTime(Date.now() + ms)
      state.frameActive = true
      await draw()
      return asked.length - before
    }
    await draw()
    expect(await leave(RETURN_AFTER_MS - 1)).toBe(0)
    expect(await leave(RETURN_AFTER_MS)).toBe(1)
    await press('select')
    expect(await leave(RETURN_AFTER_MS)).toBe(0)
    vi.useRealTimers()
  })
})
