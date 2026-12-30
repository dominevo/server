// @vitest-environment jsdom
/**
 * The bottom bar of the Calendar app (planning#1575), mounted over the fake host: which sections a window and a hub
 * get, what the host's Back does, what survives a visit to another section, where a launch target lands, and that the
 * bar never covers the last row of a grid. The fake `AppSections` keeps the active section to itself, remembers it per
 * state key and renders only the active one, in one slot, as the kit's does. The viewer evaluates the bundle again at
 * every frame mount while the kit's memory lives on: `evaluatedAgain` does the same to the app's modules.
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleBack, type BackTarget } from '../calendar-back.js'
import { CalendarDayProvider } from '../calendar-day-context.js'
import { AGENDA_DAYS, agendaWindowRange } from '../calendar-nav.js'
import { CalendarNotifyProvider } from '../calendar-notify-context.js'
import { CalendarPrefsProvider } from '../calendar-prefs-context.js'
import { CALENDAR_PREFS_DEFAULTS, withMonthMode, withView } from '../calendar-prefs.js'
import { CalendarSectionsProvider, resetCalendarSections } from '../calendar-sections-context.js'
import { CalendarSections } from '../CalendarSections.js'
import { useCalendarBack } from '../use-calendar-back.js'
import { ENGLISH, HubError, host, resetHost, setHost } from './host-stubs/fake-host.js'
import { hubHolds } from './host-stubs/fake-rules.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('react-native-safe-area-context', async () => (await import('./host-stubs/fake-host.js')).safeArea)
vi.mock('@react-navigation/native', async () => (await import('./host-stubs/fake-host.js')).navigation)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

const NOW = new Date()
const at = (hour: number): number => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate(), hour).getTime()
const calendar = { id: 'hub:family', name: 'Family', source: 'addon', enabled: true, writes: ['create', 'update', 'delete'], color: '#336699', defaultColor: '#336699', visible: true }
const meeting = { id: 'e1', calendarId: 'hub:family', title: 'Meeting', startMs: at(10), endMs: at(11) }
const NEW_EVENT = ENGLISH['v2.calendarApp.newEvent'] ?? ''
const AGENDA = ENGLISH['v2.calendarApp.view.agenda'] ?? ''

type View = ReturnType<typeof render>

/** The stack's root as the entry mounts it, with no page pushed over the sections. */
function Root(): ReactNode {
  useCalendarBack(() => null)
  return createElement(CalendarSections)
}
const app = (): ReactNode =>
  createElement(
    CalendarPrefsProvider,
    null,
    createElement(CalendarNotifyProvider, null, createElement(CalendarSectionsProvider, null, createElement(CalendarDayProvider, null, createElement(Root)))),
  )
const mount = (): View => render(app())
const active = (view: View): string | null => view.getByTestId('app-sections').getAttribute('data-active')
const tabs = (view: View): readonly string[] => view.queryAllByTestId(/^section-tab-/).map((tab) => (tab.getAttribute('data-testid') ?? '').replace('section-tab-', ''))
const open = (view: View, id: string): void => void fireEvent.click(view.getByTestId(`section-tab-${id}`))
const back = (): boolean => (host.back === null ? false : host.back())
const monthTitle = (view: View): string => view.getByTestId('calendar-title').textContent ?? ''
const later = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

beforeEach(() => {
  resetHost()
  resetCalendarSections()
  host.hub = { 'calendarsRead.listCalendars': [calendar], 'calendarsRead.listEvents': [meeting] }
})
afterEach(cleanup)

describe('the sections of the bottom bar', () => {
  it('a phone has four: Calendar, Agenda, Calendars, Notifications; it opens on the Calendar', async () => {
    hubHolds()
    const view = mount()
    await view.findByTestId('calendar-title')
    expect(tabs(view)).toEqual(['calendar', 'agenda', 'calendars', 'notify'])
    expect(active(view)).toBe('calendar')
  })

  it('a wide window has three: the calendars stay in the panel beside the grid', async () => {
    hubHolds()
    setHost({ wide: true })
    const view = mount()
    expect(await view.findByTestId('calendar-panel')).toBeTruthy()
    expect(tabs(view)).toEqual(['calendar', 'agenda', 'notify'])
  })

  it('a window that becomes wide on "Calendars" lands on the Calendar', async () => {
    hubHolds()
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'calendars')
    expect(active(view)).toBe('calendars')
    setHost({ wide: true })
    await waitFor(() => expect(active(view)).toBe('calendar'))
    expect(await view.findByTestId('calendar-panel')).toBeTruthy()
    // Back then leaves: the app knows it is on the first section.
    expect(back()).toBe(false)
  })

  it('a hub without calendar notifications has no Notifications section', async () => {
    const view = mount()
    await waitFor(() => expect(tabs(view)).toEqual(['calendar', 'agenda', 'calendars']))
  })

  it('an older hub, which refuses the read as an unknown procedure, has none either', async () => {
    host.hub['appRules.list'] = () => {
      throw new HubError('NOT_FOUND', 'any words')
    }
    const view = mount()
    await waitFor(() => expect(tabs(view)).toEqual(['calendar', 'agenda', 'calendars']))
  })

  it('the section stays, so the page can say what failed, when reading them failed', async () => {
    host.hub['appRules.list'] = () => {
      throw new Error('offline')
    }
    const view = mount()
    await later(30)
    expect(tabs(view)).toContain('notify')
  })

  it('the way to the calendars and to the notifications is the bar: no list action, no row above the list', async () => {
    hubHolds()
    const view = mount()
    await view.findByTestId('calendar-title')
    expect(view.queryByTestId('toolbar-calendars')).toBeNull()
    open(view, 'calendars')
    await view.findByText('Family')
    expect(view.queryByTestId('calendar-notify-entry')).toBeNull()
  })
})

describe('the host Back', () => {
  it('returns to the Calendar from another section, then leaves the app', async () => {
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    expect(active(view)).toBe('agenda')
    expect(back()).toBe(true)
    await waitFor(() => expect(active(view)).toBe('calendar'))
    expect(back()).toBe(false)
  })

  it('works again after the person returns to the section Back left', async () => {
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    back()
    await waitFor(() => expect(active(view)).toBe('calendar'))
    open(view, 'agenda')
    expect(back()).toBe(true)
    await waitFor(() => expect(active(view)).toBe('calendar'))
  })

  it('closes a pushed page first, whatever the section', () => {
    const popped: string[] = []
    const opened: string[] = []
    const nav: BackTarget = { isReady: () => true, canGoBack: () => true, goBack: () => void popped.push('pop') }
    expect(handleBack(nav, { active: 'notify', open: (section) => void opened.push(section) })).toBe(true)
    expect(popped).toEqual(['pop'])
    expect(opened).toEqual([])
  })

  it('does not pop a container that is not ready', () => {
    const popped: string[] = []
    const nav: BackTarget = { isReady: () => false, canGoBack: () => true, goBack: () => void popped.push('pop') }
    expect(handleBack(nav, { active: 'calendar', open: () => undefined })).toBe(false)
    expect(popped).toEqual([])
  })
})

describe('what a visit to another section keeps', () => {
  it('the day the calendar was on', async () => {
    const view = mount()
    await view.findByTestId('calendar-title')
    const today = monthTitle(view)
    fireEvent.click(view.getByTestId('calendar-next'))
    await waitFor(() => expect(monthTitle(view)).not.toBe(today))
    const browsed = monthTitle(view)
    open(view, 'agenda')
    expect(view.queryByTestId('calendar-title')).toBeNull()
    open(view, 'calendar')
    expect(monthTitle(view)).toBe(browsed)
  })

  it('a launch target is not applied again when the person comes back to the Calendar', async () => {
    const date = new Date(NOW.getFullYear(), NOW.getMonth() - 2, 10)
    setHost({ launch: { target: `day:${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-10` } })
    const view = mount()
    await waitFor(() => expect(monthTitle(view)).toContain(date.toLocaleString('en', { month: 'long' })))
    const landed = monthTitle(view)
    fireEvent.click(view.getByTestId('calendar-next'))
    await waitFor(() => expect(monthTitle(view)).not.toBe(landed))
    const browsed = monthTitle(view)
    open(view, 'agenda')
    open(view, 'calendar')
    await later(30)
    expect(monthTitle(view)).toBe(browsed)
  })
})

describe('a launch target', () => {
  it('shows the Calendar, whatever section was left open', async () => {
    hubHolds()
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'notify')
    expect(active(view)).toBe('notify')
    const date = new Date(NOW.getFullYear(), NOW.getMonth() - 2, 10)
    setHost({ launch: { target: `day:${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-10` } })
    await waitFor(() => expect(active(view)).toBe('calendar'))
    await waitFor(() => expect(monthTitle(view)).toContain(date.toLocaleString('en', { month: 'long' })))
  })
})

describe('a link to an event', () => {
  const DAY_MS = 86_400_000
  const far = { id: 'e9', calendarId: 'hub:family', title: 'Far ahead', startMs: at(10) + 40 * DAY_MS, endMs: at(11) + 40 * DAY_MS }
  const inWindow = (input: unknown): readonly object[] => {
    const window = input as { readonly startMs: number; readonly endMs: number }
    return [meeting, far].filter((event) => event.startMs < window.endMs && event.endMs > window.startMs)
  }

  it('opens on the Agenda when the Agenda is showing: the section does not change', async () => {
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    await view.findByLabelText(/^Meeting,/)
    setHost({ launch: { target: 'event:e1' } })
    expect(await view.findByTestId('calendar-form-save')).toBeTruthy()
    expect(active(view)).toBe('agenda')
  })

  it('opens from Notifications too: the Calendar shows, with the event', async () => {
    hubHolds()
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'notify')
    setHost({ launch: { target: 'event:e1' } })
    await waitFor(() => expect(active(view)).toBe('calendar'))
    expect(await view.findByTestId('calendar-form-save')).toBeTruthy()
  })

  it('opens an event weeks ahead whatever month is showing', async () => {
    host.hub['calendarsRead.listEvents'] = inWindow
    const view = mount()
    await view.findByTestId('calendar-title')
    fireEvent.click(view.getByTestId('calendar-prev'))
    fireEvent.click(view.getByTestId('calendar-prev'))
    fireEvent.click(view.getByTestId('calendar-prev'))
    await later(30)
    setHost({ launch: { target: 'event:e9' } })
    expect(await view.findByTestId('calendar-form-save')).toBeTruthy()
    expect((view.getByTestId('calendar-form-title') as HTMLInputElement).value).toBe('Far ahead')
    expect(monthTitle(view)).toContain(new Date(far.startMs).toLocaleString('en', { month: 'long' }))
  })

  it('tells the person when the event is not in the days ahead, and opens nothing', async () => {
    host.hub['calendarsRead.listEvents'] = inWindow
    const view = mount()
    await view.findByTestId('calendar-title')
    setHost({ launch: { target: 'event:gone' } })
    await waitFor(() => expect(host.notices.map((notice) => notice.title)).toEqual([ENGLISH['v2.calendarApp.target.missing.title']]))
    expect(view.queryByTestId('calendar-form-save')).toBeNull()
    // Told once: a render of the same launch says nothing more.
    setHost({ bottomInset: 1 })
    await later(30)
    expect(host.notices.length).toBe(1)
  })

  it('tells the person on the Agenda too', async () => {
    host.hub['calendarsRead.listEvents'] = inWindow
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    setHost({ launch: { target: 'event:gone' } })
    await waitFor(() => expect(host.notices.length).toBe(1))
    expect(active(view)).toBe('agenda')
  })
})

describe('a link that arrives over an event being written', () => {
  const typeNew = async (view: View, text: string): Promise<void> => {
    fireEvent.click(await view.findByLabelText(NEW_EVENT))
    fireEvent.change(await view.findByTestId('calendar-form-title'), { target: { value: text } })
  }
  const title = (view: View): string | undefined => (view.queryByTestId('calendar-form-title') as HTMLInputElement | null)?.value
  const DAY_LINK = ((): string => {
    const date = new Date(NOW.getFullYear(), NOW.getMonth() - 2, 10)
    return `day:${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-10`
  })()

  it('an event link on the Agenda asks before it throws the text away; kept, the form stays', async () => {
    host.confirmAnswer = false
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    await typeNew(view, 'half written')
    setHost({ launch: { target: 'event:e1' } })
    await waitFor(() => expect(host.asked.length).toBe(1))
    await later(30)
    expect(title(view)).toBe('half written')
    expect(active(view)).toBe('agenda')
  })

  it('a day link on the Agenda asks too; kept, the person stays on the Agenda with the form', async () => {
    host.confirmAnswer = false
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    await typeNew(view, 'half written')
    setHost({ launch: { target: DAY_LINK } })
    await waitFor(() => expect(host.asked.length).toBe(1))
    await later(30)
    expect(title(view)).toBe('half written')
    expect(active(view)).toBe('agenda')
  })

  it('a day link on the Agenda, discarded: the Calendar shows that day', async () => {
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    await typeNew(view, 'half written')
    setHost({ launch: { target: DAY_LINK } })
    await waitFor(() => expect(active(view)).toBe('calendar'))
    expect(host.asked.length).toBe(1)
    await waitFor(() => expect(monthTitle(view)).toContain(new Date(NOW.getFullYear(), NOW.getMonth() - 2, 10).toLocaleString('en', { month: 'long' })))
    expect(title(view)).toBeUndefined()
  })

  it('a day link on the Calendar asks as well', async () => {
    host.confirmAnswer = false
    const view = mount()
    await view.findByTestId('calendar-title')
    const before = monthTitle(view)
    await typeNew(view, 'half written')
    setHost({ launch: { target: DAY_LINK } })
    await waitFor(() => expect(host.asked.length).toBe(1))
    await later(30)
    expect(title(view)).toBe('half written')
    expect(monthTitle(view)).toBe(before)
  })

  it('a save in flight is waited for: its failure is said in the form, and only then the question is asked', async () => {
    host.confirmAnswer = false
    let refuse: (value: unknown) => void = () => undefined
    host.hub['calendarsEdit.createEvent'] = () => new Promise((resolve) => (refuse = resolve))
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    await typeNew(view, 'half written')
    fireEvent.click(view.getByTestId('calendar-form-save'))
    setHost({ launch: { target: DAY_LINK } })
    await later(30)
    expect(host.asked.length).toBe(0)
    expect(active(view)).toBe('agenda')
    refuse({ ok: false, reason: 'source-unavailable' })
    expect(await view.findByTestId('calendar-form-error')).toBeTruthy()
    await waitFor(() => expect(host.asked.length).toBe(1))
    expect(title(view)).toBe('half written')
    expect(active(view)).toBe('agenda')
    expect(view.getByTestId('calendar-form-error')).toBeTruthy()
  })
})

describe('the Agenda section', () => {
  it('is titled Agenda, has no view switcher, and lists the days from today', async () => {
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    expect(view.getAllByText(AGENDA).length).toBeGreaterThan(0)
    expect(view.queryByTestId('calendar-title')).toBeNull()
    expect(await view.findByLabelText(/^Meeting,/)).toBeTruthy()
  })

  it('offers New event, which starts from today even after the calendar was browsed away', async () => {
    const view = mount()
    await view.findByTestId('calendar-title')
    fireEvent.click(await view.findByLabelText(NEW_EVENT))
    const todayStart = (await view.findByTestId('calendar-form-starts')).textContent
    cleanup()
    resetCalendarSections()

    const again = mount()
    await again.findByTestId('calendar-title')
    fireEvent.click(again.getByTestId('calendar-next'))
    fireEvent.click(again.getByTestId('calendar-next'))
    fireEvent.click(await again.findByLabelText(NEW_EVENT))
    const browsedStart = (await again.findByTestId('calendar-form-starts')).textContent
    expect(browsedStart).not.toBe(todayStart)
    cleanup()
    resetCalendarSections()

    const third = mount()
    await third.findByTestId('calendar-title')
    fireEvent.click(third.getByTestId('calendar-next'))
    fireEvent.click(third.getByTestId('calendar-next'))
    open(third, 'agenda')
    fireEvent.click(await third.findByLabelText(NEW_EVENT))
    expect((await third.findByTestId('calendar-form-starts')).textContent).toBe(todayStart)
  })

  it('offers New event on a wide window too, where it has no navigation bar to hold it', async () => {
    setHost({ wide: true })
    const view = mount()
    await view.findByTestId('calendar-panel')
    open(view, 'agenda')
    expect(await view.findByLabelText(NEW_EVENT)).toBeTruthy()
    expect(view.queryByTestId('calendar-panel')).toBeNull()
  })
})

describe('the bar never covers the last row', () => {
  const pad = (view: View): string | null => view.getByTestId('calendar-body').getAttribute('data-pad-bottom')

  it('the week and day grids are padded by what the bar covers', async () => {
    host.stored.set('prefs', JSON.stringify(withView(CALENDAR_PREFS_DEFAULTS, 'week')))
    setHost({ bottomInset: 83 })
    const view = mount()
    await view.findByTestId('calendar-title')
    await waitFor(() => expect(pad(view)).toBe('83'))
  })

  it('the wide month grid too', async () => {
    setHost({ wide: true, bottomInset: 64 })
    const view = mount()
    await view.findByTestId('calendar-panel')
    expect(pad(view)).toBe('64')
  })

  it('the phone month and the agenda are lists that clear the bar themselves: no second padding', async () => {
    setHost({ bottomInset: 83 })
    const view = mount()
    await view.findByTestId('calendar-title')
    expect(pad(view)).toBeNull()
    open(view, 'agenda')
    expect(pad(view)).toBeNull()
  })
})

/**
 * The app as a bundle the viewer evaluated again: the app's modules are fresh, while the host's (the mocked kit, with
 * what it remembers per state key and what the device stores) are the ones already loaded, as in the viewer.
 */
interface Bundle {
  readonly mount: () => View
}
async function evaluatedAgain(): Promise<Bundle> {
  vi.resetModules()
  const [prefs, notify, sections, day, root, backHook] = await Promise.all([
    import('../calendar-prefs-context.js'),
    import('../calendar-notify-context.js'),
    import('../calendar-sections-context.js'),
    import('../calendar-day-context.js'),
    import('../CalendarSections.js'),
    import('../use-calendar-back.js'),
  ])
  function AgainRoot(): ReactNode {
    backHook.useCalendarBack(() => null)
    return createElement(root.CalendarSections)
  }
  const tree = (): ReactNode =>
    createElement(
      prefs.CalendarPrefsProvider,
      null,
      createElement(notify.CalendarNotifyProvider, null, createElement(sections.CalendarSectionsProvider, null, createElement(day.CalendarDayProvider, null, createElement(AgainRoot)))),
    )
  return { mount: () => render(tree()) }
}

describe('a bundle the viewer evaluated again, over a kit that still remembers the section', () => {
  it('Back returns to the Calendar from the section the kit restored, then leaves', async () => {
    const first = mount()
    await first.findByTestId('calendar-title')
    open(first, 'agenda')
    cleanup()
    const bundle = await evaluatedAgain()
    const view = bundle.mount()
    await waitFor(() => expect(active(view)).toBe('agenda'))
    await waitFor(() => expect(back()).toBe(true))
    await waitFor(() => expect(active(view)).toBe('calendar'))
    expect(back()).toBe(false)
  })

  it('a day link lands on the Calendar, on that day', async () => {
    const first = mount()
    await first.findByTestId('calendar-title')
    open(first, 'agenda')
    cleanup()
    const bundle = await evaluatedAgain()
    const date = new Date(NOW.getFullYear(), NOW.getMonth() - 2, 10)
    setHost({ launch: { target: `day:${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-10` } })
    const view = bundle.mount()
    await waitFor(() => expect(active(view)).toBe('calendar'))
    await waitFor(() => expect(monthTitle(view)).toContain(date.toLocaleString('en', { month: 'long' })))
  })

  it('a section asked for in one evaluation is not what the next one finds under its own request', async () => {
    hubHolds()
    const first = mount()
    await first.findByTestId('calendar-title')
    open(first, 'agenda')
    expect(back()).toBe(true)
    await waitFor(() => expect(active(first)).toBe('calendar'))
    // Under the key of that request the kit now remembers Notifications.
    open(first, 'notify')
    cleanup()
    const bundle = await evaluatedAgain()
    const view = bundle.mount()
    await waitFor(() => expect(tabs(view).length).toBeGreaterThan(0))
    await waitFor(() => expect(back()).toBe(true))
    await waitFor(() => expect(active(view)).toBe('calendar'))
  })
})

describe('the section the kit remembers belongs to one hub and one person', () => {
  it('another person on this device opens on the Calendar', async () => {
    const first = mount()
    await first.findByTestId('calendar-title')
    open(first, 'agenda')
    cleanup()
    resetCalendarSections()
    host.scope = 'hub-a/bob'
    const view = mount()
    await view.findByTestId('calendar-title')
    expect(active(view)).toBe('calendar')
  })

  it('another hub too, and the first person finds their section again', async () => {
    const first = mount()
    await first.findByTestId('calendar-title')
    open(first, 'agenda')
    cleanup()
    resetCalendarSections()
    host.scope = 'hub-b/alice'
    const other = mount()
    await other.findByTestId('calendar-title')
    expect(active(other)).toBe('calendar')
    cleanup()
    resetCalendarSections()
    host.scope = 'hub-a/alice'
    const again = mount()
    await waitFor(() => expect(active(again)).toBe('agenda'))
  })
})

describe('Calendar and Agenda are the same component in the same slot of the bar', () => {
  it('a tap on an event still waiting for the hub does not open its sheet in the other section', async () => {
    setHost({ feature: 'pending' })
    const view = mount()
    fireEvent.click(await view.findByLabelText(/^Meeting,/))
    open(view, 'agenda')
    await view.findByLabelText(/^Meeting,/)
    setHost({ feature: 'granted' })
    await later(60)
    expect(view.queryByTestId('calendar-form-save')).toBeNull()
    expect(view.queryByTestId('calendar-detail-header')).toBeNull()
  })

  it('a sheet open on the Calendar is not open on the Agenda the app moved to', async () => {
    setHost({ feature: 'denied' })
    const view = mount()
    fireEvent.click(await view.findByLabelText(/^Meeting,/))
    await view.findByTestId('calendar-detail-header')
    open(view, 'agenda')
    await waitFor(() => expect(active(view)).toBe('agenda'))
    expect(view.queryByTestId('calendar-detail-header')).toBeNull()
  })
})

describe('the bar never covers the last row, second round', () => {
  it('the expanded phone month is a grid too: padded by what the bar covers', async () => {
    host.stored.set('prefs', JSON.stringify(withMonthMode(CALENDAR_PREFS_DEFAULTS, 'expanded')))
    setHost({ bottomInset: 83 })
    const view = mount()
    await view.findByTestId('calendar-title')
    await waitFor(() => expect(view.getByTestId('calendar-body').getAttribute('data-pad-bottom')).toBe('83'))
  })

  it('the wide side panel of calendars ends above the bar', async () => {
    setHost({ wide: true, bottomInset: 64 })
    const view = mount()
    await view.findByTestId('calendar-panel')
    const pad = Number(view.getByTestId('calendar-panel-scroll').getAttribute('data-pad-bottom'))
    expect(pad).toBeGreaterThanOrEqual(64 + 16)
  })
})

describe('the line about calendars that cannot be read', () => {
  const blocked = { ...calendar, readBlocked: { reason: 'unreachable' } }
  const LINE = 'calendar-blocked-line'

  it('on the wide Agenda leads to the Calendar, where the panel of calendars is', async () => {
    host.hub['calendarsRead.listCalendars'] = [blocked]
    setHost({ wide: true })
    const view = mount()
    await view.findByTestId('calendar-panel')
    open(view, 'agenda')
    fireEvent.click(await view.findByTestId(LINE))
    await waitFor(() => expect(active(view)).toBe('calendar'))
    expect(await view.findByTestId('calendar-panel')).toBeTruthy()
  })

  it('on the phone leads to Calendars, from the Calendar and from the Agenda', async () => {
    host.hub['calendarsRead.listCalendars'] = [blocked]
    const view = mount()
    fireEvent.click(await view.findByTestId(LINE))
    await waitFor(() => expect(active(view)).toBe('calendars'))
    open(view, 'agenda')
    fireEvent.click(await view.findByTestId(LINE))
    await waitFor(() => expect(active(view)).toBe('calendars'))
  })

  it('on the wide Calendar is plain text: the panel is beside it', async () => {
    host.hub['calendarsRead.listCalendars'] = [blocked]
    setHost({ wide: true })
    const view = mount()
    expect((await view.findByTestId(LINE)).getAttribute('role')).toBeNull()
  })
})

describe('the Agenda past its first window of days', () => {
  const DAY_MS = 86_400_000
  const later90 = { id: 'e90', calendarId: 'hub:family', title: 'Much later', startMs: at(10) + 90 * DAY_MS, endMs: at(11) + 90 * DAY_MS }
  // Half an hour into the first day of the second window: inside the day of slack of the first window's read too.
  const onTheBorder = { id: 'e59', calendarId: 'hub:family', title: 'On the border', startMs: agendaWindowRange(at(0), 1).firstDayMs + DAY_MS / 48, endMs: agendaWindowRange(at(0), 1).firstDayMs + DAY_MS / 24 }
  const windowOf = (input: unknown): { readonly startMs: number; readonly endMs: number } => input as { readonly startMs: number; readonly endMs: number }
  const all = [meeting, later90]
  const inWindow = (input: unknown, events: readonly (typeof meeting)[] = all): readonly object[] => events.filter((event) => event.startMs < windowOf(input).endMs && event.endMs > windowOf(input).startMs)
  /** Which of the Agenda's windows a read is for: 0 is the first. */
  const windowsFromToday = (input: unknown): number => (windowOf(input).startMs + DAY_MS - at(0)) / (AGENDA_DAYS * DAY_MS)
  const windowIndex = (input: unknown): number => Math.round(windowsFromToday(input))
  /** The month that is shown first reads its own days, which begin at no window of the Agenda (but for a clock change). */
  const isOfTheAgenda = (input: unknown): boolean => Math.abs(windowsFromToday(input) - windowIndex(input)) < 0.1 / AGENDA_DAYS
  const agenda = async (): Promise<View> => {
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    await view.findByLabelText(/^Meeting,/)
    return view
  }
  const scrollToEnd = (view: View): void => void fireEvent.scroll(view.getByTestId('calendar-agenda-list'))

  it('reaching the end of the list loads the days that follow', async () => {
    host.hub['calendarsRead.listEvents'] = (input: unknown) => inWindow(input)
    const view = await agenda()
    expect(view.queryByLabelText(/^Much later,/)).toBeNull()
    scrollToEnd(view)
    expect(await view.findByLabelText(/^Much later,/)).toBeTruthy()
    expect(view.getByLabelText(/^Meeting,/)).toBeTruthy()
  })

  it('an event both windows answer, at their border, is listed once', async () => {
    const answers: number[] = []
    host.hub['calendarsRead.listEvents'] = (input: unknown) => {
      const found = inWindow(input, [meeting, onTheBorder])
      if (found.includes(onTheBorder)) answers.push(windowIndex(input))
      return found
    }
    const view = await agenda()
    scrollToEnd(view)
    await waitFor(() => expect(answers).toEqual([0, 1]))
    await waitFor(() => expect(view.queryByTestId('calendar-agenda-more-loading')).toBeNull())
    expect(view.getAllByLabelText(/^On the border,/)).toHaveLength(1)
  })

  it('scrolling that does not reach the end reads nothing more', async () => {
    const reads: number[] = []
    host.hub['calendarsRead.listEvents'] = (input: unknown) => {
      reads.push(windowIndex(input))
      return inWindow(input)
    }
    const view = await agenda()
    const before = reads.length
    host.scrollMetrics = { offsetY: 100, viewportHeight: 800, contentHeight: 4000 }
    scrollToEnd(view)
    await later(40)
    expect(reads.length).toBe(before)
  })

  it('says it is loading at the end of the list, and keeps the list', async () => {
    let answerMore: (value: unknown) => void = () => undefined
    host.hub['calendarsRead.listEvents'] = (input: unknown) => (windowIndex(input) > 0 ? new Promise((resolve) => (answerMore = () => resolve(inWindow(input)))) : inWindow(input))
    const view = await agenda()
    scrollToEnd(view)
    expect(await view.findByTestId('calendar-agenda-more-loading')).toBeTruthy()
    expect(view.getByLabelText(/^Meeting,/)).toBeTruthy()
    answerMore(undefined)
    expect(await view.findByLabelText(/^Much later,/)).toBeTruthy()
    expect(view.queryByTestId('calendar-agenda-more-loading')).toBeNull()
  })

  it('says so when the following days could not be read, keeps the list, and a press reads that window again and no other', async () => {
    let fail = true
    const reads: number[] = []
    host.hub['calendarsRead.listEvents'] = (input: unknown) => {
      reads.push(windowIndex(input))
      if (windowIndex(input) === 1 && fail) throw new Error('offline')
      return inWindow(input)
    }
    const view = await agenda()
    scrollToEnd(view)
    const row = await view.findByTestId('calendar-agenda-more-failed')
    expect(row.textContent).toContain(ENGLISH['v2.calendarApp.agendaMore.failed'])
    expect(view.getByLabelText(/^Meeting,/)).toBeTruthy()
    fail = false
    const before = reads.length
    fireEvent.click(row)
    expect(await view.findByLabelText(/^Much later,/)).toBeTruthy()
    expect(view.queryByTestId('calendar-agenda-more-failed')).toBeNull()
    expect(reads.slice(before)).toEqual([1])
  })

  it('keeps the days already loaded while a third window loads', async () => {
    host.hub['calendarsRead.listEvents'] = (input: unknown) => (windowIndex(input) > 1 ? new Promise(() => undefined) : inWindow(input))
    const view = await agenda()
    scrollToEnd(view)
    await view.findByLabelText(/^Much later,/)
    scrollToEnd(view)
    expect(await view.findByTestId('calendar-agenda-more-loading')).toBeTruthy()
    expect(view.getByLabelText(/^Much later,/)).toBeTruthy()
  })

  it('keeps the days already loaded when a later window fails', async () => {
    host.hub['calendarsRead.listEvents'] = (input: unknown) => {
      if (windowIndex(input) === 2) throw new Error('offline')
      return inWindow(input)
    }
    const view = await agenda()
    scrollToEnd(view)
    await view.findByLabelText(/^Much later,/)
    scrollToEnd(view)
    expect(await view.findByTestId('calendar-agenda-more-failed')).toBeTruthy()
    expect(view.getByLabelText(/^Much later,/)).toBeTruthy()
    expect(view.getByLabelText(/^Meeting,/)).toBeTruthy()
  })

  it('an agenda with nothing in its first window looks further before it says nothing is coming', async () => {
    host.hub['calendarsRead.listEvents'] = (input: unknown) => inWindow(input, [later90])
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    expect(await view.findByLabelText(/^Much later,/)).toBeTruthy()
  })

  it('looks window by window, each within what the hub answers, stops at the bound, and then says nothing is coming', async () => {
    const reads: number[] = []
    host.hub['calendarsRead.listEvents'] = (input: unknown) => {
      if (isOfTheAgenda(input)) reads.push(windowIndex(input))
      return []
    }
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    expect(await view.findByTestId('calendar-empty-agenda')).toBeTruthy()
    expect(view.queryByTestId('calendar-agenda-more-failed')).toBeNull()
    expect([...new Set(reads)].sort()).toEqual([0, 1, 2, 3, 4, 5])
    const settled = reads.length
    await later(40)
    expect(reads.length).toBe(settled)
  })
})
