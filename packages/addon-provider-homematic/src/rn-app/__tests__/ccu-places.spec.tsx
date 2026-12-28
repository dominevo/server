/** @vitest-environment jsdom */
/** The app reopens on the room the person had open and on the CCU they picked (planning#1685). */
import React from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

interface FakePlace {
  readonly ready: boolean
  readonly value: unknown
}
interface ListProps {
  readonly state: string
  readonly error: { readonly onRetry: () => void }
  readonly renderRow: (
    row: unknown,
    fold: { readonly detail: null },
  ) => React.ReactElement<{ readonly onPress: () => void }>
}
interface Picker {
  readonly value: string
  readonly onChange: (id: string) => void
}
interface Pushed {
  readonly onBack: () => void
}
interface ToolbarAction {
  readonly id: string
  readonly onPress: () => void
}
interface Section {
  readonly id: string
  readonly render: () => React.ReactNode
}

const host = vi.hoisted(() => ({
  older: false,
  ready: true,
  places: new Map<string, unknown>(),
  watchers: new Set<() => void>(),
  stored: new Map<string, string>(),
  readStored: null as (() => Promise<string | null>) | null,
  section: 'rooms',
  answers: new Map<string, (input: string) => Promise<unknown>>(),
  /** Every CCU whose rooms were asked for. */
  asked: [] as string[],
  list: null as ListProps | null,
  picker: null as Picker | null,
  pushed: null as Pushed | null,
  /** The heating strip above the table. */
  strip: null as (() => void) | null,
  reload: null as (() => void) | null,
}))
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
const tell = (): void => host.watchers.forEach((told) => told())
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
    [name],
  )
  return { ...state, set }
}
const storage = {
  ready: true,
  getItem: async (key: string) =>
    host.readStored === null ? (host.stored.get(key) ?? null) : host.readStored(),
  setItem: async (key: string, value: string) => void host.stored.set(key, value),
  removeItem: async () => undefined,
}
const client = {
  mutate: async (
    _cap: string,
    _method: string,
    call: { readonly action: string; readonly input: { readonly integrationId?: string } },
  ): Promise<unknown> => {
    const of = call.input.integrationId ?? ''
    if (call.action === 'listCcuRooms') host.asked.push(of)
    const answer = host.answers.get(call.action)
    if (answer === undefined) throw new Error(`no answer for ${call.action}`)
    return answer(of)
  },
}

vi.mock('react-native', () => {
  const el = (tag: string) => (props: { readonly children?: React.ReactNode }) =>
    React.createElement(tag, null, props.children)
  return {
    View: el('div'),
    Text: el('span'),
    Pressable: el('button'),
    TextInput: () => null,
    StyleSheet: { create: <T,>(s: T): T => s, hairlineWidth: 1 },
  }
})
vi.mock('@dominevo/viewer-kit', () => {
  const nothing = (): null => null
  return {
    AppSections: (p: {
      readonly sections: readonly Section[]
      readonly settings?: { readonly render: () => React.ReactNode }
    }) => {
      if (host.section === 'settings') return p.settings?.render() ?? null
      return p.sections.find((s) => s.id === host.section)?.render() ?? null
    },
    DataList: (p: ListProps) => {
      host.list = p
      return React.createElement('ol', { 'data-state': p.state })
    },
    SelectRow: (p: Picker) => {
      host.picker = p
      return null
    },
    Section: (p: { readonly children?: React.ReactNode }) => p.children,
    KitScreenScroll: (p: { readonly children?: React.ReactNode }) => p.children,
    DataListRow: nothing,
    MenuRow: (p: { readonly onPress: () => void }) => {
      host.strip = p.onPress
      return null
    },
    ScreenToolbar: (p: { readonly actions?: readonly ToolbarAction[] }) => {
      host.reload = p.actions?.find((a) => a.id === 'refresh')?.onPress ?? null
      return null
    },
    EmptyState: nothing,
    Icon: nothing,
    SkeletonBox: () => React.createElement('hr'),
    useKitTheme: () => ({ colors: {} }),
    useCapClient: () => client,
    useConfirm: () => async () => true,
    useNotice: () => nothing,
    useKitStorage: () => storage,
    // Read at every import: the factory itself runs once.
    get useKitPlace() {
      return host.older ? undefined : useFakePlace
    },
  }
})
vi.mock('../use-ccu-t.js', () => ({ useCcuT: () => (key: string) => key }))
vi.mock('../DevicesSection.js', () => ({ DevicesSection: () => null }))
vi.mock('../AutomationsSection.js', () => ({ AutomationsSection: () => null }))
vi.mock('../OverviewTab.js', () => ({ OverviewTab: () => null }))
vi.mock('../DeviceSheet.js', () => ({ DeviceSheet: () => null }))
vi.mock('../RoomSheets.js', () => ({ NameSheet: () => null, ChannelsSheet: () => null }))
vi.mock('../HeatingPanel.js', () => ({ GroupSheet: () => null }))
vi.mock('../RoomScreen.js', () => ({
  RoomScreen: (p: Pushed & { readonly room: { readonly name: string } }) => {
    host.pushed = p
    return React.createElement('main', { 'data-page': p.room.name })
  },
}))
vi.mock('../HeatingScreen.js', () => ({
  HeatingScreen: (p: Pushed) => {
    host.pushed = p
    return React.createElement('main', { 'data-page': 'outside' })
  },
}))

const ccu = (integrationId: string, connected = true): unknown => ({
  integrationId,
  name: integrationId,
  connected,
})
const room = (id: string, name: string): unknown => ({ id, name, channels: [] })
const roomsOf =
  (...rooms: readonly unknown[]) =>
  async (): Promise<unknown> => ({
    rooms,
    channels: [],
  })
const HEATING = {
  groups: [],
  groupsError: null,
  thermostats: [],
  groupCandidates: [],
  newGroupCandidates: [],
}
const later = (value: unknown) => {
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
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0))

let view: ReturnType<typeof render>
let App: React.ComponentType
let CurrentApp: React.ComponentType
/** The app of a viewer without `useKitPlace`, which the app looks for once, when its bundle loads. */
let OlderApp: React.ComponentType
// Loaded here, once each: inside a test, a slow import that outlives its test meets the reset of the next one.
beforeAll(async () => {
  CurrentApp = (await import('../CcuPluginApp.js')).CcuPluginApp
  vi.resetModules()
  host.older = true
  OlderApp = (await import('../CcuPluginApp.js')).CcuPluginApp
}, 120_000)
const open = async (): Promise<void> => {
  App = host.older ? OlderApp : CurrentApp
  await act(async () => {
    view = render(<App />)
    await settle()
  })
}
const go = (section: string): Promise<void> =>
  act(async () => {
    host.section = section
    view.rerender(<App />)
    await settle()
  })
const pushedPage = (): string | null =>
  view.container.querySelector('main')?.getAttribute('data-page') ?? null
const listState = (): string | null =>
  view.container.querySelector('ol')?.getAttribute('data-state') ?? null

beforeEach(() => {
  Object.assign(host, {
    older: false,
    ready: true,
    readStored: null,
    section: 'rooms',
    asked: [],
    list: null,
    picker: null,
    pushed: null,
    strip: null,
    reload: null,
  })
  host.places.clear()
  host.watchers.clear()
  host.stored.clear()
  host.answers.clear()
  cache.clear()
  host.answers.set('listCcus', async () => [ccu('ccu-a')])
  host.answers.set('listCcuRooms', roomsOf(room('12', 'Kitchen'), room('13', 'Hall')))
  host.answers.set('listHeatingGroups', async () => HEATING)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the room that was open', () => {
  const kitchen = { integrationId: 'ccu-a', kind: 'room', id: '12' }

  it('is remembered with its CCU when it is opened, and forgotten on Back', async () => {
    await open()
    await act(async () =>
      host.list?.renderRow(room('13', 'Hall'), { detail: null }).props.onPress(),
    )
    expect(pushedPage()).toBe('Hall')
    expect(host.places.get('room')).toEqual({ ...kitchen, id: '13' })
    await act(async () => host.pushed?.onBack())
    expect(pushedPage()).toBeNull()
    expect(host.places.has('room')).toBe(false)
  })

  it('comes back once the rooms have answered', async () => {
    host.places.set('room', kitchen)
    const rooms = later({ rooms: [room('12', 'Kitchen')], channels: [] })
    host.answers.set('listCcuRooms', rooms.read)
    await open()
    expect(listState()).toBe('loading')
    expect(host.places.get('room')).toEqual(kitchen)
    await rooms.give()
    expect(pushedPage()).toBe('Kitchen')
  })

  it('is forgotten when the rooms answered without it', async () => {
    host.places.set('room', { ...kitchen, id: '99' })
    await open()
    expect(pushedPage()).toBeNull()
    expect(listState()).toBe('ready')
    expect(host.places.has('room')).toBe(false)
  })

  it('is kept when the rooms could not be read', async () => {
    host.places.set('room', kitchen)
    host.answers.set('listCcuRooms', () => Promise.reject(new Error('offline')))
    await open()
    expect(listState()).toBe('error')
    expect(host.places.get('room')).toEqual(kitchen)
    host.answers.set('listCcuRooms', roomsOf(room('12', 'Kitchen')))
    await act(async () => {
      host.list?.error.onRetry()
      await settle()
    })
    expect(pushedPage()).toBe('Kitchen')
  })

  it('of another CCU does not open the room with the same id here', async () => {
    host.places.set('room', { ...kitchen, integrationId: 'ccu-b' })
    await open()
    expect(pushedPage()).toBeNull()
    expect(listState()).toBe('ready')
    expect(host.places.has('room')).toBe(true)
  })

  it('may be the heating outside the rooms: the table does not show itself first', async () => {
    host.places.set('room', { integrationId: 'ccu-a', kind: 'outside' })
    const heating = later(HEATING)
    host.answers.set('listHeatingGroups', heating.read)
    await open()
    expect(listState()).toBe('loading')
    await heating.give()
    expect(pushedPage()).toBe('outside')
  })

  describe('and is the heating outside the rooms, over a table the person can use', () => {
    const outside = { integrationId: 'ccu-a', kind: 'outside' }
    beforeEach(() => {
      host.places.set('room', outside)
    })
    const opensOnlyWhenPressed = async (): Promise<void> => {
      expect(pushedPage()).toBeNull()
      expect(host.places.get('room')).toEqual(outside)
      await act(async () => host.strip?.())
      expect(pushedPage()).toBe('outside')
      await act(async () => host.pushed?.onBack())
      expect(pushedPage()).toBeNull()
      expect(host.places.has('room')).toBe(false)
    }

    it('does not open by itself when a reload brings the heating that had failed', async () => {
      host.answers.set('listHeatingGroups', () => Promise.reject(new Error('offline')))
      await open()
      expect(listState()).toBe('ready')
      host.answers.set('listHeatingGroups', async () => HEATING)
      await act(async () => {
        host.reload?.()
        await settle()
      })
      await opensOnlyWhenPressed()
    })

    it('is waited for no longer than a second', async () => {
      const heating = later(HEATING)
      host.answers.set('listHeatingGroups', heating.read)
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      App = CurrentApp
      view = render(<App />)
      // The CCU list answers first: the section, and its wait, begin after it.
      await act(() => vi.advanceTimersByTimeAsync(0))
      await act(() => vi.advanceTimersByTimeAsync(900))
      expect(listState()).toBe('loading')
      await act(() => vi.advanceTimersByTimeAsync(200))
      expect(listState()).toBe('ready')
      vi.useRealTimers()
      await heating.give()
      await opensOnlyWhenPressed()
    })
  })

  it.each([
    ['12'],
    [{ kind: 'room', id: '12' }],
    [{ ...kitchen, id: 12 }],
    [{ ...kitchen, kind: 'floor' }],
  ])('ignores a remembered value of another shape: %j', async (value) => {
    host.places.set('room', value)
    await open()
    expect(pushedPage()).toBeNull()
    expect(listState()).toBe('ready')
  })

  it('waits while the viewer has not read it yet', async () => {
    host.ready = false
    host.places.set('room', kitchen)
    await open()
    expect(listState()).toBe('loading')
    host.ready = true
    await act(async () => tell())
    expect(pushedPage()).toBe('Kitchen')
  })

  it('is plain state on a viewer too old to remember it', async () => {
    host.older = true
    host.places.set('room', kitchen)
    await open()
    expect(pushedPage()).toBeNull()
    await act(async () =>
      host.list?.renderRow(room('13', 'Hall'), { detail: null }).props.onPress(),
    )
    expect(pushedPage()).toBe('Hall')
    await act(async () => host.pushed?.onBack())
    expect(pushedPage()).toBeNull()
  })
})

describe('the CCU that was picked', () => {
  beforeEach(() => {
    host.answers.set('listCcus', async () => [ccu('ccu-a'), ccu('ccu-b')])
  })

  it('is stored when it is picked and shown at the next opening', async () => {
    host.section = 'settings'
    await open()
    expect(host.picker?.value).toBe('ccu-a')
    await act(async () => host.picker?.onChange('ccu-b'))
    expect(host.picker?.value).toBe('ccu-b')
    expect([...host.stored.values()]).toEqual(['ccu-b'])
    cleanup()
    await open()
    expect(host.picker?.value).toBe('ccu-b')
  })

  it('is waited for: the default CCU is never asked first', async () => {
    let give: (value: string) => void = () => undefined
    host.readStored = () => new Promise((resolve) => (give = resolve))
    await open()
    expect(host.asked).toEqual([])
    await act(async () => {
      give('ccu-b')
      await settle()
    })
    expect(host.asked).toEqual(['ccu-b'])
  })

  it('is not waited for with a single CCU', async () => {
    host.answers.set('listCcus', async () => [ccu('ccu-a')])
    host.readStored = () => new Promise(() => undefined)
    await open()
    expect(host.asked).toEqual(['ccu-a'])
  })

  it('is waited for no longer than a second', async () => {
    host.readStored = () => new Promise(() => undefined)
    vi.useFakeTimers()
    App = CurrentApp
    view = render(<App />)
    await act(() => vi.advanceTimersByTimeAsync(900))
    expect(host.asked).toEqual([])
    await act(() => vi.advanceTimersByTimeAsync(200))
    expect(host.asked).toEqual(['ccu-a'])
  })

  it('that is no longer in the list gives way to the default and stays stored', async () => {
    host.section = 'settings'
    await open()
    await act(async () => host.picker?.onChange('ccu-b'))
    cleanup()
    host.answers.set('listCcus', async () => [ccu('ccu-a', false), ccu('ccu-c')])
    host.section = 'rooms'
    host.asked = []
    await open()
    expect(host.asked).toEqual(['ccu-c'])
    expect([...host.stored.values()]).toEqual(['ccu-b'])
  })

  it('that cannot be read gives way to the default', async () => {
    host.readStored = () => Promise.reject(new Error('locked'))
    await open()
    expect(host.asked).toEqual(['ccu-a'])
  })

  it('brings its room back, not the one of the default', async () => {
    host.section = 'settings'
    await open()
    await act(async () => host.picker?.onChange('ccu-b'))
    await go('rooms')
    await act(async () =>
      host.list?.renderRow(room('12', 'Kitchen'), { detail: null }).props.onPress(),
    )
    cleanup()
    host.asked = []
    await open()
    expect(host.asked).toEqual(['ccu-b'])
    expect(pushedPage()).toBe('Kitchen')
  })
})
