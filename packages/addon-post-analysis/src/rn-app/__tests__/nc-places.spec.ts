// @vitest-environment jsdom
/** The app reopens on the rule or the Settings page the person had open (host API 35, planning#1685). */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
  answers: new Map<string, Answer>(),
  list: null as ListProps | null,
  editor: null as EditorProps | null,
  mounts: 0,
  tabs: null as Tabs | null,
  jump: null as ((page: string) => void) | null,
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
        host.section = p.initial
      }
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
vi.mock('../RuleEditorHost.js', () => ({
  RuleEditorHost: (p: EditorProps) => {
    React.useState(() => (host.mounts += 1))
    host.editor = p
    return React.createElement('form', { 'data-rule': `${p.editing.family}:${p.editing.ruleId}` })
  },
}))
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
vi.mock('../AlarmSettingsPage.js', () => ({ AlarmSettingsPage: page('alarm') }))
vi.mock('../PhonePage.js', () => ({ PhonePage: page('phone') }))
vi.mock('../ExportsPage.js', () => ({ ExportsPage: page('exports') }))
/** A Settings page draws the tab strip it is handed, as the real ones do in their frame. */
const settingsPage = async (name: string): Promise<() => React.JSX.Element> => {
  const { NcTabsContext } = await import('../NcUi.js')
  return () => React.createElement('main', { 'data-page': name }, React.useContext(NcTabsContext))
}
vi.mock('../TargetsTab.js', async () => ({ TargetsTab: await settingsPage('targets') }))
vi.mock('../SnoozeTab.js', async () => ({ SnoozeTab: await settingsPage('snooze') }))
vi.mock('../RuleHistoryPage.js', () => ({ RuleHistoryPage: page('rule-history') }))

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
  host.params = params
}
const go = async (section: string): Promise<void> => {
  host.section = section
  await draw()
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
  })
  host.places.clear()
  host.watchers.clear()
  host.answers.clear()
  host.menu.clear()
  cache.clear()
  host.answers.set('nc.listRules', rules('r1', 'r2'))
})
afterEach(() => {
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

  it('that names nothing does not bring the last one back', async () => {
    await link({ rule: 'r2' })
    await open()
    await link({ other: 'x' })
    act(tell)
    await draw()
    expect(editor()).toBeNull()
    expect(host.places.has('rule')).toBe(false)
  })

  it('is not undone by a plain opening of the app after it', async () => {
    await link({ rule: 'r2' })
    await open()
    host.params = {}
    await draw()
    expect(editor()).toBe('event:r2')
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
