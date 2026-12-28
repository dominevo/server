// @vitest-environment jsdom
/** The app reopens on the rule or the Settings page the person had open (host API 35, planning#1685). */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NcSettingsPageId } from '../nc-model.js'

type Answer = () => Promise<unknown>
interface FakePlace {
  readonly ready: boolean
  readonly value: unknown
}
interface EditorProps {
  readonly editing: { readonly family: string; readonly ruleId: string }
  readonly onClose: () => void
  readonly onChanged: () => void
}
interface ListProps {
  readonly state: string
  readonly table: { readonly rows?: unknown }
  readonly onRowPress: (row: unknown) => void
  readonly error: { readonly onRetry: () => void }
}
interface Tabs {
  readonly value: string
  readonly onChange: (id: string) => void
}

/** The viewer around the app: what it remembers, the link it was opened with, the section on screen. */
const host = vi.hoisted(() => ({
  older: false,
  /** A link gives the places a new `set`, as the viewer does. */
  links: 0,
  ready: true,
  places: new Map<string, unknown>(),
  watchers: new Set<() => void>(),
  params: {} as Readonly<Record<string, string>>,
  section: '',
  stateKey: '',
  /** What the bar last showed under each key, as the viewer keeps it. */
  shown: new Map<string, string>(),
  /** The page on screen holds an unsaved draft; the person's answer to the question; how often it was asked. */
  dirty: false,
  leave: async (): Promise<boolean> => true,
  asked: 0,
  answers: new Map<string, Answer>(),
  list: null as ListProps | null,
  editor: null as EditorProps | null,
  mounts: 0,
  tabs: null as Tabs | null,
  jump: null as ((page: NcSettingsPageId) => void) | null,
  menu: new Map<string, () => void>(),
}))
const tell = (): void => host.watchers.forEach((told) => told())
const cache = new Map<string, FakePlace>()
const readPlace = (name: string): FakePlace => {
  const next = host.ready
    ? { ready: true, value: host.places.get(name) ?? null }
    : { ready: false, value: null }
  const held = cache.get(name)
  if (held !== undefined && held.ready === next.ready && held.value === next.value) return held
  cache.set(name, next)
  return next
}
function useFakePlace(name: string) {
  const watch = React.useCallback((told: () => void) => {
    host.watchers.add(told)
    return () => void host.watchers.delete(told)
  }, [])
  const state = React.useSyncExternalStore(watch, () => readPlace(name))
  const set = React.useCallback(
    (value: unknown): void => {
      if (value === null) host.places.delete(name)
      else host.places.set(name, value)
      tell()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [name, host.links],
  )
  return { ...state, set }
}

vi.mock('@dominevo/viewer-kit', () => {
  const nothing = (): null => null
  const through = (p: { readonly children?: React.ReactNode }): React.ReactNode => p.children
  const known: Readonly<Record<string, unknown>> = {
    AppSections: (p: {
      readonly sections: readonly { readonly id: string; readonly render: () => React.ReactNode }[]
      readonly initial: string
      readonly stateKey: string
    }) => {
      if (host.stateKey !== p.stateKey) {
        host.stateKey = p.stateKey
        host.section = host.shown.get(p.stateKey) ?? p.initial
      }
      host.shown.set(p.stateKey, host.section)
      return p.sections.find((s) => s.id === host.section)?.render() ?? null
    },
    KitScreenScroll: through,
    MenuRow: (p: { readonly label: string; readonly onPress: () => void }) => {
      host.menu.set(p.label, p.onPress)
      return null
    },
    DataList: (p: ListProps) => {
      host.list = p
      return React.createElement('ol', { 'data-state': p.state })
    },
    SegmentedTabs: (p: Tabs) => {
      host.tabs = p
      return null
    },
    SkeletonBox: () => React.createElement('hr'),
    useKitTheme: () => ({ colors: {} }),
    useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
    useKitLaunchParams: () => host.params,
    useCapClient: () => client,
    useNotice: () => nothing,
    useConfirm: () => async () => true,
  }
  // The rest of the kit is drawn as nothing: this spec is about where the app is.
  return new Proxy(known, {
    // Read at every import: the factory itself runs once.
    get: (all, name) =>
      name === 'useKitPlace'
        ? host.older
          ? undefined
          : useFakePlace
        : typeof name === 'string' && !(name in all) && name !== 'then'
          ? nothing
          : Reflect.get(all, name),
    has: () => true,
  })
})
/** A page with a draft registers its guard as the real ones do (`leave-guard.spec.ts`). */
const fakeDraft = async (): Promise<() => void> => {
  const { NcTabGuardContext } = await import('../NcUi.js')
  const { draftGuard, useTabGuard } = await import('../nc-tab-guard.js')
  const ask = (): Promise<boolean> => {
    host.asked += 1
    return host.leave()
  }
  return () =>
    useTabGuard(
      React.useContext(NcTabGuardContext),
      draftGuard(() => host.dirty, ask),
    )
}
// One context for every run of the bundle, so the fake editor reads the one the app gives.
vi.mock('../nc-jump.js', async () => {
  const react = await import('react')
  return { NcJumpContext: react.createContext(null) }
})
vi.mock('../RuleEditorHost.js', async () => {
  const useDraft = await fakeDraft()
  const { NcJumpContext } = await import('../nc-jump.js')
  return {
    RuleEditorHost: (p: EditorProps) => {
      useDraft()
      host.jump = React.useContext(NcJumpContext)
      React.useState(() => (host.mounts += 1))
      host.editor = p
      return React.createElement('form', { 'data-rule': `${p.editing.family}:${p.editing.ruleId}` })
    },
  }
})
vi.mock('../ui/PickerSheet.js', () => ({
  PickerSheet: (p: { readonly children?: React.ReactNode }) => p.children,
}))
vi.mock('../NcUi.js', async () => {
  const react = await import('react')
  return {
    NcTabsContext: react.createContext(null),
    NcBackContext: react.createContext(null),
    NcTabGuardContext: react.createContext(null),
    BlockSkeleton: () => React.createElement('hr'),
    ReadWarning: () => null,
    Muted: () => null,
    SectionRoot: (p: {
      readonly actions?: readonly { readonly id: string; readonly onPress: () => void }[]
      readonly children?: React.ReactNode
    }) => {
      for (const a of p.actions ?? []) host.menu.set(a.id, a.onPress)
      return p.children
    },
  }
})
const page = (name: string) => () => React.createElement('main', { 'data-page': name })
vi.mock('../InboxTab.js', () => ({ InboxTab: page('history') }))
vi.mock('../GroupsTab.js', () => ({ GroupsTab: page('groups') }))
vi.mock('../HistoryTab.js', () => ({ HistoryTab: page('deliveries') }))
vi.mock('../AlarmSettingsPage.js', async () => {
  const useDraft = await fakeDraft()
  return {
    AlarmSettingsPage: () => {
      useDraft()
      React.useState(() => (host.mounts += 1))
      return React.createElement('main', { 'data-page': 'alarm' })
    },
  }
})
vi.mock('../PhonePage.js', () => ({ PhonePage: page('phone') }))
vi.mock('../ExportsPage.js', () => ({ ExportsPage: page('exports') }))
/** A Settings page draws the tab strip it is handed, as the real ones do in their frame. */
const settingsPage = async (name: string): Promise<() => React.JSX.Element> => {
  const { NcTabsContext } = await import('../NcUi.js')
  return () => React.createElement('main', { 'data-page': name }, React.useContext(NcTabsContext))
}
vi.mock('../TargetsTab.js', async () => ({ TargetsTab: await settingsPage('targets') }))
vi.mock('../SnoozeTab.js', async () => ({ SnoozeTab: await settingsPage('snooze') }))
vi.mock('../RuleHistoryPage.js', () => ({
  RuleHistoryPage: (p: { readonly ruleId: string }) =>
    React.createElement('main', { 'data-page': `rule-history:${p.ruleId}` }),
}))

const eventRule = (id: string): unknown => ({
  id,
  name: id,
  enabled: true,
  delivery: 'immediate',
  conditions: {},
  targets: [{ targetId: 't1' }],
  createdBy: 'u1',
  createdAt: 1,
  updatedAt: 1,
  readOnly: false,
  ownerUserId: 'u1',
})
const lapseRule = (id: string): unknown => ({
  id,
  name: id,
  deviceIds: [7],
  schedule: { windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 0, endMinute: 60 }] },
  targets: [{ targetId: 't1' }],
  createdBy: 'u1',
  createdAt: 1,
  updatedAt: 1,
  readOnly: false,
  ownerUserId: 'u1',
})
const answer = async (cap: string, method: string, input: unknown): Promise<unknown> => {
  if (cap === 'auth') return { id: 'u1', username: 'someone', isAdmin: true }
  if (cap !== 'addons') return []
  const action = /"action":"([\w.]+)"/.exec(JSON.stringify(input))?.[1] ?? method
  return host.answers.get(action)?.() ?? { rules: [], snoozes: [] }
}
const client = { query: answer, mutate: answer }

let box: HTMLElement
let root: Root
let App: React.ComponentType
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0))
const draw = (): Promise<void> =>
  act(async () => {
    root.render(React.createElement(App))
    await settle()
  })
/** The app as it starts: a new run of its bundle, over what the viewer remembers. */
const open = async (): Promise<void> => {
  vi.resetModules()
  App = (await import('../NcPluginApp.js')).NcPluginApp
  box = document.createElement('div')
  root = createRoot(box)
  await draw()
}
/** A link ends the places of the app, then hands it the params. */
const link = async (params: Readonly<Record<string, string>>): Promise<void> => {
  if (!host.older) host.places.clear()
  host.links += 1
  // The viewer hands a new object at every launch, also for the same link.
  host.params = { ...params }
}
const go = async (section: string): Promise<void> => {
  host.section = section
  await draw()
}
/** A link that reaches the app while it is open. */
const arrive = async (params: Readonly<Record<string, string>>): Promise<void> => {
  await link(params)
  act(tell)
  await draw()
}
const openRule = async (ruleId: string): Promise<void> => {
  await go('rules')
  await act(async () => host.list?.onRowPress({ family: 'event', ruleId }))
}
const later = (value: unknown): { readonly read: Answer; readonly give: () => Promise<void> } => {
  let done: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    done = resolve
  })
  return {
    read: () => gate.then(() => value),
    give: () =>
      act(async () => {
        done()
        await settle()
      }),
  }
}
const rules =
  (...ids: string[]): Answer =>
  async () => ({ rules: ids.map(eventRule) })
const editor = (): string | null => box.querySelector('form')?.getAttribute('data-rule') ?? null
const listState = (): string | null => box.querySelector('ol')?.getAttribute('data-state') ?? null
const shownPage = (): string | null => box.querySelector('main')?.getAttribute('data-page') ?? null
const press = (label: string): Promise<void> => act(async () => host.menu.get(label)?.())

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.assign(host, {
    older: false,
    ready: true,
    params: {},
    section: '',
    stateKey: '',
    list: null,
    editor: null,
    mounts: 0,
    tabs: null,
    dirty: false,
    leave: async () => true,
    asked: 0,
  })
  host.shown.clear()
  host.places.clear()
  host.watchers.clear()
  host.answers.clear()
  host.menu.clear()
  cache.clear()
  host.answers.set('nc.listRules', rules('r1', 'r2'))
})
afterEach(() => {
  vi.useRealTimers()
  act(() => root.unmount())
  vi.unstubAllGlobals()
})

describe('the rule that was open', () => {
  const remembered = { family: 'event', ruleId: 'r1' }

  it('is remembered when it is opened and forgotten on Back', async () => {
    await open()
    await go('rules')
    await act(async () => host.list?.onRowPress({ family: 'event', ruleId: 'r2' }))
    expect(editor()).toBe('event:r2')
    expect(host.places.get('rule')).toEqual({ family: 'event', ruleId: 'r2' })
    await act(async () => host.editor?.onClose())
    expect(editor()).toBeNull()
    expect(host.places.has('rule')).toBe(false)
  })

  it('comes back once the list has answered with it, not before', async () => {
    host.places.set('rule', remembered)
    const list = later({ rules: [eventRule('r1')] })
    host.answers.set('nc.listRules', list.read)
    await open()
    await go('rules')
    expect(editor()).toBeNull()
    expect(host.places.get('rule')).toEqual(remembered)
    await list.give()
    expect(editor()).toBe('event:r1')
  })

  it('waits for the list of its own family, with the table still loading', async () => {
    host.places.set('rule', { family: 'timelapse', ruleId: 'gone' })
    const list = later({ rules: [] })
    host.answers.set('nc.listTimelapseRules', list.read)
    await open()
    await go('rules')
    expect(listState()).toBe('loading')
    expect(host.places.has('rule')).toBe(true)
    await list.give()
    expect(listState()).toBe('ready')
    expect(host.places.has('rule')).toBe(false)
  })

  it('is forgotten when the list answered without it', async () => {
    host.places.set('rule', { family: 'event', ruleId: 'gone' })
    await open()
    await go('rules')
    expect(editor()).toBeNull()
    expect(listState()).toBe('ready')
    expect(host.places.has('rule')).toBe(false)
  })

  it('is kept when the list could not be read, and opens after a retry', async () => {
    host.places.set('rule', remembered)
    host.answers.set('nc.listRules', () => Promise.reject(new Error('offline')))
    await open()
    await go('rules')
    expect(editor()).toBeNull()
    expect(listState()).toBe('error')
    expect(host.places.get('rule')).toEqual(remembered)
    host.answers.set('nc.listRules', rules('r1'))
    await act(async () => {
      host.list?.error.onRetry()
      await settle()
    })
    expect(editor()).toBe('event:r1')
  })

  it('stays open when a reload drops its row', async () => {
    host.places.set('rule', remembered)
    await open()
    await go('rules')
    host.answers.set('nc.listRules', rules('r2'))
    await act(async () => {
      host.editor?.onChanged()
      await settle()
    })
    expect(editor()).toBe('event:r1')
    expect(host.mounts).toBe(1)
  })

  it('is never a rule not saved yet', async () => {
    await open()
    await go('rules')
    await press('new')
    await press('Event rule')
    expect(editor()).toBe('event:new')
    expect(host.places.has('rule')).toBe(false)
  })

  it.each([
    ['r1'],
    [7],
    [{ family: 'other', ruleId: 'r1' }],
    [{ family: 'event' }],
    [{ family: 'event', ruleId: 'new' }],
  ])('ignores a remembered value of another shape: %j', async (value) => {
    host.places.set('rule', value)
    await open()
    await go('rules')
    expect(editor()).toBeNull()
    expect(listState()).toBe('ready')
  })
})

describe('the Settings page that was open', () => {
  it('comes back, and a tab change moves it', async () => {
    host.places.set('settings-page', 'snooze')
    await open()
    await go('nc-settings')
    expect(shownPage()).toBe('snooze')
    await act(async () => {
      host.tabs?.onChange('targets')
      await settle()
    })
    expect(shownPage()).toBe('targets')
    expect(host.places.get('settings-page')).toBe('targets')
  })

  it('is the first page for a name this version does not know', async () => {
    host.places.set('settings-page', 'gone')
    await open()
    await go('nc-settings')
    expect(shownPage()).toBe('phone')
  })
})

describe('a link', () => {
  it('wins over the remembered rule, opens at once and becomes the place', async () => {
    host.places.set('rule', { family: 'event', ruleId: 'r1' })
    host.answers.set('nc.listRules', later({ rules: [] }).read)
    await link({ rule: 'r2' })
    await open()
    expect(editor()).toBe('event:r2')
    expect(host.places.get('rule')).toEqual({ family: 'event', ruleId: 'r2' })
  })

  it('to a rule that is gone lets the editor say so', async () => {
    await link({ rule: 'gone' })
    await open()
    expect(editor()).toBe('event:gone')
  })

  it('to a Settings page becomes the place', async () => {
    await link({ settingsPage: 'snooze' })
    await open()
    expect(shownPage()).toBe('snooze')
    expect(host.places.get('settings-page')).toBe('snooze')
  })

  it('that reaches the open app moves it, and Back does not return to the linked rule', async () => {
    await open()
    await link({ rule: 'r2' })
    await draw()
    expect(editor()).toBe('event:r2')
    await act(async () => host.editor?.onClose())
    await go('groups')
    await go('rules')
    expect(editor()).toBeNull()
  })

  it('that names nothing leaves the app where it is, and does not bring the last one back', async () => {
    await link({ rule: 'r2' })
    await open()
    await arrive({ other: 'x' })
    expect(editor()).toBe('event:r2')
    expect(host.places.get('rule')).toEqual({ family: 'event', ruleId: 'r2' })
    await act(async () => host.editor?.onClose())
    await arrive({ other: 'x' })
    expect(editor()).toBeNull()
    expect(host.places.has('rule')).toBe(false)
  })

  it('followed twice opens the rule again after it was closed', async () => {
    await link({ rule: 'r2' })
    await open()
    await act(async () => host.editor?.onClose())
    await go('groups')
    await arrive({ rule: 'r2' })
    expect(editor()).toBe('event:r2')
  })

  it('moves an open editor with nothing unsaved, without asking', async () => {
    await open()
    await openRule('r1')
    await arrive({ rule: 'r2' })
    expect(editor()).toBe('event:r2')
    expect(host.asked).toBe(0)
    expect(host.places.get('rule')).toEqual({ family: 'event', ruleId: 'r2' })
  })

  it('to a rule history opens it also when Rules is already open, over the editor or another history', async () => {
    await open()
    await openRule('r1')
    await arrive({ ruleHistory: 'r2' })
    expect(editor()).toBeNull()
    expect(shownPage()).toBe('rule-history:r2')
    await arrive({ ruleHistory: 'r1' })
    expect(shownPage()).toBe('rule-history:r1')
    await arrive({ rule: 'r2' })
    expect(shownPage()).toBeNull()
    expect(editor()).toBe('event:r2')
  })

  it('is not undone by a plain opening of the app after it', async () => {
    await link({ rule: 'r2' })
    await open()
    host.params = {}
    await draw()
    expect(editor()).toBe('event:r2')
  })
})

describe.each([
  ['a viewer that remembers', false],
  ['an older viewer', true],
])('an unsaved draft and a link, on %s', (_name, older) => {
  const r1 = { family: 'event', ruleId: 'r1' }
  beforeEach(() => {
    host.older = older
  })
  const placed = (name: string, value: unknown): void => {
    if (!older) expect(host.places.get(name) ?? null).toEqual(value)
  }
  const dirtyRule = async (): Promise<void> => {
    await open()
    await openRule('r1')
    host.dirty = true
  }
  const dirtyAlarm = async (): Promise<void> => {
    await open()
    await arrive({ settingsPage: 'alarm' })
    expect(shownPage()).toBe('alarm')
    host.mounts = 0
    host.dirty = true
  }

  it('refused, the person stays with the draft, and the place is that page', async () => {
    await dirtyRule()
    host.leave = async () => false
    await arrive({ rule: 'r2' })
    expect([editor(), host.mounts, host.asked]).toEqual(['event:r1', 1, 1])
    placed('rule', r1)
    await arrive({ rule: 'r2' })
    expect([editor(), host.mounts, host.asked]).toEqual(['event:r1', 1, 2])
  })

  it('accepted, the link lands; until the answer nothing moves', async () => {
    await dirtyRule()
    let answerIt: (ok: boolean) => void = () => undefined
    host.leave = () => new Promise((resolve) => (answerIt = resolve))
    await arrive({ rule: 'r2' })
    expect([editor(), host.mounts]).toEqual(['event:r1', 1])
    placed('rule', r1)
    await act(async () => {
      answerIt(true)
      await settle()
    })
    expect(editor()).toBe('event:r2')
    placed('rule', { family: 'event', ruleId: 'r2' })
  })

  it('a second link while the question is open does not ask twice, and is the one that lands', async () => {
    await dirtyRule()
    let answerIt: (ok: boolean) => void = () => undefined
    host.leave = () => new Promise((resolve) => (answerIt = resolve))
    await arrive({ rule: 'r2' })
    await arrive({ settingsPage: 'snooze' })
    expect(host.asked).toBe(1)
    await act(async () => {
      answerIt(true)
      await settle()
    })
    expect(shownPage()).toBe('snooze')
  })

  it.each([
    [{ rule: 'r1' }],
    [{ other: 'x' }],
  ])('a link to the same rule or to nothing does not ask: %j', async (params) => {
    await dirtyRule()
    await arrive(params)
    await arrive(params)
    expect([editor(), host.mounts, host.asked]).toEqual(['event:r1', 1, 0])
    placed('rule', r1)
  })

  it('a rule not saved yet is a draft too', async () => {
    await open()
    await go('rules')
    await press('new')
    await press('Event rule')
    host.dirty = true
    host.leave = async () => false
    await arrive({ ruleHistory: 'r2' })
    expect([editor(), host.asked]).toEqual(['event:new', 1])
    placed('rule', null)
  })

  it.each([
    [{ rule: 'r2' }],
    [{ settingsPage: 'snooze' }],
    [{ section: 'history' }],
  ])('the alarm page keeps its changes when a link is refused, and leaves when it is accepted: %j', async (params) => {
    await dirtyAlarm()
    host.leave = async () => false
    await arrive(params)
    expect([shownPage(), host.mounts, host.asked]).toEqual(['alarm', 0, 1])
    placed('settings-page', 'alarm')
    host.leave = async () => true
    await arrive(params)
    expect(shownPage()).not.toBe('alarm')
  })

  it('the alarm page is not asked about a link to itself or to nothing', async () => {
    await dirtyAlarm()
    await arrive({ settingsPage: 'alarm' })
    await arrive({ other: 'x' })
    expect([shownPage(), host.mounts, host.asked]).toEqual(['alarm', 0, 0])
    placed('settings-page', 'alarm')
  })
})

it('a link to the remembered rule still asks when the draft is on another page', async () => {
  host.places.set('rule', { family: 'event', ruleId: 'r1' })
  host.places.set('settings-page', 'alarm')
  await open()
  await go('nc-settings')
  host.dirty = true
  host.leave = async () => false
  await arrive({ rule: 'r1' })
  expect([shownPage(), host.asked]).toEqual(['alarm', 1])
})

it('a second jump to the same Settings page moves the app again', async () => {
  await open()
  await openRule('r1')
  await act(async () => host.jump?.('alarm'))
  expect(shownPage()).toBe('alarm')
  await openRule('r2')
  await act(async () => host.jump?.('alarm'))
  expect(editor()).toBeNull()
  expect(shownPage()).toBe('alarm')
})

describe('a remembered rule and a table the person can use', () => {
  const lapse = { family: 'timelapse', ruleId: 't1' }
  const lapses = async (): Promise<unknown> => ({ rules: [lapseRule('t1')] })
  const reload = (): Promise<void> =>
    act(async () => {
      host.list?.error.onRetry()
      await settle()
    })

  it('comes back when its list, not the events, answers', async () => {
    host.places.set('rule', lapse)
    host.answers.set('nc.listTimelapseRules', lapses)
    await open()
    await go('rules')
    expect(editor()).toBe('timelapse:t1')
  })

  it('does not open after a reload once the table was shown, and stays the place', async () => {
    host.places.set('rule', lapse)
    host.answers.set('nc.listTimelapseRules', () => Promise.reject(new Error('offline')))
    await open()
    await go('rules')
    expect(listState()).toBe('ready')
    host.answers.set('nc.listTimelapseRules', lapses)
    await reload()
    expect(editor()).toBeNull()
    expect(host.places.get('rule')).toEqual(lapse)
    await act(async () => host.list?.onRowPress(lapse))
    expect(editor()).toBe('timelapse:t1')
  })

  it('waits a second at most, then the table and its + are there and nothing opens by itself', async () => {
    host.places.set('rule', lapse)
    const list = later({ rules: [lapseRule('t1')] })
    host.answers.set('nc.listTimelapseRules', list.read)
    await open()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    host.section = 'rules'
    await act(async () => root.render(React.createElement(App)))
    await act(() => vi.advanceTimersByTimeAsync(900))
    expect(listState()).toBe('loading')
    expect(host.menu.has('new')).toBe(false)
    await act(() => vi.advanceTimersByTimeAsync(200))
    expect(listState()).toBe('ready')
    expect(host.menu.has('new')).toBe(true)
    vi.useRealTimers()
    await list.give()
    expect(editor()).toBeNull()
    expect(host.places.get('rule')).toEqual(lapse)
  })
})

describe('the viewer around it', () => {
  it('has not read the places yet: the app waits instead of opening its first page', async () => {
    host.ready = false
    host.places.set('settings-page', 'snooze')
    await open()
    expect(box.querySelector('hr')).not.toBeNull()
    expect(shownPage()).toBeNull()
    host.ready = true
    await act(async () => tell())
    expect(shownPage()).toBe('history')
  })

  it('is too old to remember: the app works as plain state, and a link still moves it', async () => {
    host.older = true
    host.places.set('rule', { family: 'event', ruleId: 'r1' })
    await open()
    await go('rules')
    expect(editor()).toBeNull()
    await act(async () => host.list?.onRowPress({ family: 'event', ruleId: 'r1' }))
    expect(editor()).toBe('event:r1')
    await link({ settingsPage: 'snooze' })
    await draw()
    expect(shownPage()).toBe('snooze')
    await go('rules')
    expect(editor()).toBeNull()
  })
})
