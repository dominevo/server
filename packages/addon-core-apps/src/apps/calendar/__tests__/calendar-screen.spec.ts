// @vitest-environment jsdom
/**
 * The Calendar screen of the bundle, mounted over a fake host (`host-stubs/fake-host`): the viewer's own screen specs,
 * case by case. A failed read is an error with Retry (never an empty day), the write controls exist only for a session
 * that holds `calendars.edit` on a calendar that lists the write, a refusal keeps its sheet open, an answer that arrives
 * after the person moved on touches nothing, and a landing target is applied once per launch.
 *
 * Differences from the viewer's spec, each forced by the bundle's host (planning#1475): the landing target is the
 * `target` launch param of host API 25, a NEW object at every open (there is no router param to clear, so "consumes the
 * param" is "applied once per object"); the toolbar's New action is found by its label (the kit's action has no testID).
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CalendarPrefsProvider } from '../calendar-prefs-context.js'
import { CALENDAR_PREFS_DEFAULTS, withMonthMode } from '../calendar-prefs.js'
import { CalendarScreen } from '../CalendarScreen.js'
import { ENGLISH, host, platform, resetHost, setHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('react-native-safe-area-context', async () => (await import('./host-stubs/fake-host.js')).safeArea)
vi.mock('@react-navigation/native', async () => (await import('./host-stubs/fake-host.js')).navigation)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

const NOW = new Date()
const at = (hour: number): number => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate(), hour).getTime()

const calendar = (writes: readonly string[]): object => ({ id: 'hub:family', name: 'Family', source: 'addon', enabled: true, writes, color: '#336699', defaultColor: '#336699', visible: true })
const meeting = { id: 'e1', calendarId: 'hub:family', title: 'Meeting', startMs: at(10), endMs: at(11) }
const dentist = { id: '101', calendarId: 'hub:family', title: 'Dentist', startMs: at(14), endMs: at(15) }

interface HubOptions {
  readonly writes?: readonly string[]
  readonly deleteEvent?: unknown
  readonly listCalendars?: unknown
  readonly events?: readonly object[]
  readonly extra?: Record<string, unknown>
}

function useHub(options: HubOptions = {}): void {
  host.hub = {
    'calendars-read.listCalendars': options.listCalendars ?? [calendar(options.writes ?? ['create', 'update', 'delete'])],
    'calendars-read.listEvents': options.events ?? [meeting],
    'calendars-edit.deleteEvent': options.deleteEvent ?? { ok: true },
    ...options.extra,
  }
}

const wrapper = (): ReactNode => createElement(CalendarPrefsProvider, null, createElement(CalendarScreen))
const mount = (): ReturnType<typeof render> => render(wrapper())
const expandedPrefs = (): void => void host.stored.set('prefs', JSON.stringify(withMonthMode(CALENDAR_PREFS_DEFAULTS, 'expanded')))
const todayId = (): string => `calendar-day-${new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate()).getTime()}`
const later = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const titleOf = (view: ReturnType<typeof render>): string => (view.getByTestId('calendar-form-title') as HTMLInputElement).value
const noForm = (view: ReturnType<typeof render>): boolean => view.queryByTestId('calendar-form-title') === null
const monthTitle = (view: ReturnType<typeof render>): string => view.getByTestId('calendar-title').textContent ?? ''
const disabled = (el: HTMLElement): boolean => el.closest('[aria-disabled="true"]') !== null
const NEW_EVENT = ENGLISH['v2.calendarApp.newEvent'] ?? ''

interface Deferred<T = unknown> {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
}
const deferred = <T = unknown>(): Deferred<T> => {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
const dayTarget = (months: number): { readonly date: Date; readonly target: string } => {
  const date = new Date(NOW.getFullYear(), NOW.getMonth() - months, 10)
  return { date, target: `day:${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-10` }
}

beforeEach(() => {
  resetHost()
  useHub()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('CalendarScreen', () => {
  it('a failed read shows the error with Retry, not an empty day', async () => {
    useHub({
      listCalendars: () => {
        throw new Error('hub unreachable')
      },
    })
    const view = mount()
    expect(await view.findByText('Calendar not available')).toBeTruthy()
    expect(view.getByText('Retry')).toBeTruthy()
    expect(view.queryByTestId('calendar-empty-day')).toBeNull()
  })

  it('without calendars.edit there is no New event and no Edit or Delete', async () => {
    setHost({ feature: 'denied' })
    const view = mount()
    fireEvent.click(await view.findByLabelText(/^Meeting,/))
    expect(await view.findByTestId('calendar-detail-header')).toBeTruthy()
    expect(view.queryByLabelText(NEW_EVENT)).toBeNull()
    expect(view.queryByTestId('calendar-detail-edit')).toBeNull()
    expect(view.queryByTestId('calendar-detail-delete')).toBeNull()
    expect(view.queryByTestId('calendar-form-save')).toBeNull()
  })

  it('with calendars.edit the toolbar offers New event', async () => {
    const view = mount()
    await view.findByLabelText(/^Meeting,/)
    expect(await view.findByLabelText(NEW_EVENT)).toBeTruthy()
  })

  it('a calendar that does not list the write offers no Edit or Delete either', async () => {
    useHub({ writes: [] })
    const view = mount()
    fireEvent.click(await view.findByLabelText(/^Meeting,/))
    expect(await view.findByTestId('calendar-detail-header')).toBeTruthy()
    expect(view.queryByTestId('calendar-detail-edit')).toBeNull()
    expect(view.queryByTestId('calendar-detail-delete')).toBeNull()
  })

  it('a tap on an editable event goes straight to the edit form, with Delete inside it', async () => {
    const view = mount()
    fireEvent.click(await view.findByLabelText(/^Meeting,/))
    expect(await view.findByTestId('calendar-form-save')).toBeTruthy()
    expect(view.queryByTestId('calendar-detail-header')).toBeNull()
    expect(view.getByTestId('calendar-form-delete')).toBeTruthy()
  })

  it('an event whose calendar lists only delete opens the read-only detail with Delete', async () => {
    useHub({ writes: ['delete'] })
    const view = mount()
    fireEvent.click(await view.findByLabelText(/^Meeting,/))
    expect(await view.findByTestId('calendar-detail-header')).toBeTruthy()
    expect(view.queryByTestId('calendar-form-save')).toBeNull()
    expect(view.getByTestId('calendar-detail-delete')).toBeTruthy()
  })

  it('a delete the hub refuses is shown in the form, which stays open with what was typed', async () => {
    useHub({ deleteEvent: { ok: false, reason: 'source-unavailable' } })
    const view = mount()
    fireEvent.click(await view.findByLabelText(/^Meeting,/))
    fireEvent.change(await view.findByTestId('calendar-form-title'), { target: { value: 'Meeting moved' } })
    fireEvent.click(view.getByTestId('calendar-form-delete'))
    const error = await waitFor(() => view.getByTestId('calendar-form-error'))
    expect(error.textContent).toBe('The calendar source is not reachable right now.')
    expect(view.getByTestId('calendar-form-save')).toBeTruthy()
    expect(titleOf(view)).toBe('Meeting moved')
  })

  it('a save the hub refuses is shown in the form, which stays open with what was typed', async () => {
    useHub({ extra: { 'calendars-edit.updateEvent': { ok: false, reason: 'source-unavailable' } } })
    const view = mount()
    fireEvent.click(await view.findByLabelText(/^Meeting,/))
    fireEvent.change(await view.findByTestId('calendar-form-title'), { target: { value: 'Meeting moved' } })
    fireEvent.click(view.getByTestId('calendar-form-save'))
    const error = await waitFor(() => view.getByTestId('calendar-form-error'))
    expect(error.textContent).toBe('The calendar source is not reachable right now.')
    expect(titleOf(view)).toBe('Meeting moved')
  })

  it('a delete the hub refuses on a delete-only event is shown in the detail sheet, which stays open', async () => {
    useHub({ writes: ['delete'], deleteEvent: { ok: false, reason: 'source-unavailable' } })
    const view = mount()
    fireEvent.click(await view.findByLabelText(/^Meeting,/))
    fireEvent.click(await view.findByTestId('calendar-detail-delete'))
    const error = await waitFor(() => view.getByTestId('calendar-detail-error'))
    expect(error.textContent).toBe('The calendar source is not reachable right now.')
    expect(view.getByTestId('calendar-detail-header')).toBeTruthy()
  })

  it('an accepted delete leaves nothing open, so the screen answers again', async () => {
    const view = mount()
    fireEvent.click(await view.findByLabelText(/^Meeting,/))
    fireEvent.click(await view.findByTestId('calendar-form-delete'))
    await waitFor(() => expect(view.queryByTestId('calendar-form-save')).toBeNull())
    expect(view.queryByTestId('calendar-detail-header')).toBeNull()
  })

  it('an event: landing target opens the edit form of an editable event (the Dentist is neutral, the id 101)', async () => {
    useHub({ events: [meeting, dentist] })
    setHost({ launch: { target: 'event:101' } })
    const view = mount()
    expect(await waitFor(() => titleOf(view))).toBe('Dentist')
  })

  it('an event: landing target on a read-only event opens the detail', async () => {
    useHub({ writes: [], events: [meeting, dentist] })
    setHost({ launch: { target: 'event:101' } })
    const view = mount()
    const header = await view.findByTestId('calendar-detail-header')
    expect(header.textContent).toContain('Dentist')
  })

  it('an unreadable or unknown target opens nothing', async () => {
    setHost({ launch: { target: 'event:999' } })
    const view = mount()
    await view.findByLabelText(/^Meeting,/)
    await waitFor(() => expect(view.queryByTestId('calendar-detail-header')).toBeNull())
    expect(noForm(view)).toBe(true)
  })

  it('a day: target jumps to that day', async () => {
    const { date, target } = dayTarget(2)
    setHost({ launch: { target } })
    const view = mount()
    await waitFor(() => expect(monthTitle(view)).toContain(date.toLocaleString('en', { month: 'long' })))
  })

  it('landing on the SAME day again after browsing away applies it again, and a re-render alone does not', async () => {
    const { date, target } = dayTarget(2)
    setHost({ launch: { target } })
    const view = mount()
    await waitFor(() => expect(monthTitle(view)).toContain(date.toLocaleString('en', { month: 'long' })))
    const landed = monthTitle(view)
    fireEvent.click(view.getByTestId('calendar-next'))
    await waitFor(() => expect(monthTitle(view)).not.toBe(landed))
    const browsed = monthTitle(view)
    await later(30)
    expect(monthTitle(view)).toBe(browsed)
    setHost({ launch: { target } })
    await waitFor(() => expect(monthTitle(view)).toBe(landed))
  })

  describe('the expanded phone month', () => {
    it('is compact by default, and the toggle switches it and remembers the choice', async () => {
      const view = mount()
      await view.findByLabelText(/^Meeting,/)
      fireEvent.click(view.getByTestId('calendar-month-mode'))
      await waitFor(() => expect(host.stored.get('prefs')).toContain('"monthMode":"expanded"'))
      fireEvent.click(view.getByTestId('calendar-month-mode'))
      await waitFor(() => expect(host.stored.get('prefs')).toContain('"monthMode":"compact"'))
    })

    it('has no toggle outside the month view', async () => {
      const view = mount()
      await view.findByLabelText(/^Meeting,/)
      fireEvent.click(view.getByText('Agenda'))
      expect(view.queryByTestId('calendar-month-mode')).toBeNull()
    })

    it('a tap on a day opens that day\'s list; an empty day says so', async () => {
      expandedPrefs()
      const view = mount()
      const empty = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() === 15 ? 16 : 15).getTime()
      fireEvent.click(await view.findByTestId(`calendar-day-${empty}`))
      expect(await view.findByTestId('calendar-day-sheet-empty')).toBeTruthy()
    })

    it('a tap on a day lists its events, and an event there opens the edit form with the list closed', async () => {
      expandedPrefs()
      const view = mount()
      await view.findByLabelText(ENGLISH['v2.calendarApp.monthCollapse'] ?? '')
      fireEvent.click(await view.findByTestId(todayId()))
      expect(await view.findByTestId('calendar-day-sheet-header')).toBeTruthy()
      fireEvent.click(await view.findByLabelText(/^Meeting,/))
      expect(await view.findByTestId('calendar-form-save')).toBeTruthy()
      await waitFor(() => expect(view.queryByTestId('calendar-day-sheet-header')).toBeNull())
    })
  })

  describe('one function opens every event (planning#1474)', () => {
    const openDayList = async (view: ReturnType<typeof render>): Promise<void> => {
      await view.findByLabelText(ENGLISH['v2.calendarApp.monthCollapse'] ?? '')
      fireEvent.click(await view.findByTestId(todayId()))
      await view.findByTestId('calendar-day-sheet-header')
    }

    it('on the web an event in the day list opens the form and closes the list', async () => {
      platform.OS = 'web'
      expandedPrefs()
      const view = mount()
      await openDayList(view)
      fireEvent.click(await view.findByLabelText(/^Meeting,/))
      expect(await view.findByTestId('calendar-form-save')).toBeTruthy()
      await waitFor(() => expect(view.queryByTestId('calendar-day-sheet-header')).toBeNull())
    })

    it('a landing target with the day list open replaces it, one sheet at a time', async () => {
      useHub({ events: [meeting, dentist] })
      expandedPrefs()
      const view = mount()
      await openDayList(view)
      setHost({ launch: { target: 'event:101' } })
      await waitFor(() => expect(view.queryByTestId('calendar-day-sheet-header')).toBeNull())
      // The list is gone BEFORE the form is presented: two native modals never swap in one render.
      expect(noForm(view)).toBe(true)
      await waitFor(() => expect(titleOf(view)).toBe('Dentist'), { timeout: 3000 })
      expect(host.asked).toEqual([])
    })

    it('a landing target over an untouched form just switches to the other event', async () => {
      useHub({ events: [meeting, dentist] })
      setHost({ launch: { target: 'event:e1' } })
      const view = mount()
      await waitFor(() => expect(titleOf(view)).toBe('Meeting'))
      setHost({ launch: { target: 'event:101' } })
      await waitFor(() => expect(noForm(view)).toBe(true))
      await waitFor(() => expect(titleOf(view)).toBe('Dentist'), { timeout: 3000 })
      expect(host.asked).toEqual([])
    })

    it('a landing target over a form with typed input asks first, and "keep" leaves the form and the typing alone', async () => {
      useHub({ events: [meeting, dentist] })
      setHost({ confirmAnswer: false, launch: { target: 'event:e1' } })
      const view = mount()
      await waitFor(() => expect(titleOf(view)).toBe('Meeting'))
      fireEvent.change(view.getByTestId('calendar-form-title'), { target: { value: 'Meeting moved' } })
      setHost({ launch: { target: 'event:101' } })
      await waitFor(() => expect(host.asked).toEqual(['Discard your changes?']))
      await waitFor(() => expect(host.warnings.some((line) => line.includes('dropped'))).toBe(true))
      expect(titleOf(view)).toBe('Meeting moved')
    })

    it('a landing target over a form with typed input switches once the person discards', async () => {
      useHub({ events: [meeting, dentist] })
      setHost({ confirmAnswer: true, launch: { target: 'event:e1' } })
      const view = mount()
      await waitFor(() => expect(titleOf(view)).toBe('Meeting'))
      fireEvent.change(view.getByTestId('calendar-form-title'), { target: { value: 'Meeting moved' } })
      setHost({ launch: { target: 'event:101' } })
      await waitFor(() => expect(titleOf(view)).toBe('Dentist'), { timeout: 3000 })
      expect(host.asked).toEqual(['Discard your changes?'])
    })

    it('a request answered after the screen is gone does nothing', async () => {
      useHub({ events: [meeting, dentist] })
      const answer = deferred<boolean>()
      setHost({ confirmAnswer: answer.promise, launch: { target: 'event:e1' } })
      const view = mount()
      await waitFor(() => expect(titleOf(view)).toBe('Meeting'))
      fireEvent.change(view.getByTestId('calendar-form-title'), { target: { value: 'Meeting moved' } })
      setHost({ launch: { target: 'event:101' } })
      await waitFor(() => expect(host.asked.length).toBe(1))
      view.unmount()
      answer.resolve(false)
      await later(20)
      expect(host.warnings.some((line) => line.includes('dropped'))).toBe(false)
    })

    it('a tap before the hub has said who the session is waits, then opens the form by the answer', async () => {
      setHost({ feature: 'pending' })
      const view = mount()
      fireEvent.click(await view.findByLabelText(/^Meeting,/))
      await later(20)
      expect(view.queryByTestId('calendar-detail-header')).toBeNull()
      expect(noForm(view)).toBe(true)
      setHost({ feature: 'granted' })
      expect(await view.findByTestId('calendar-form-title')).toBeTruthy()
      expect(view.queryByTestId('calendar-detail-header')).toBeNull()
    })
  })

  describe('a request is judged against the sheet it is for (planning#1474)', () => {
    const withDentist = (extra: Record<string, unknown> = {}): void => useHub({ events: [meeting, dentist], extra })

    describe('a save that settles after the person moved on', () => {
      async function openThenCancelDuringSave(save: Deferred): Promise<ReturnType<typeof render>> {
        withDentist({ 'calendars-edit.updateEvent': () => save.promise })
        const view = mount()
        fireEvent.click(await view.findByLabelText(/^Meeting,/))
        await waitFor(() => expect(titleOf(view)).toBe('Meeting'))
        fireEvent.click(view.getByTestId('calendar-form-save'))
        fireEvent.click(view.getByText('Cancel'))
        await waitFor(() => expect(noForm(view)).toBe(true))
        fireEvent.click(await view.findByLabelText(/^Dentist,/))
        await waitFor(() => expect(titleOf(view)).toBe('Dentist'), { timeout: 3000 })
        return view
      }

      it('success: the other event stays open', async () => {
        const save = deferred()
        const view = await openThenCancelDuringSave(save)
        save.resolve({ ok: true })
        await later(40)
        expect(titleOf(view)).toBe('Dentist')
      })

      it('failure: its error is not written into the other event\'s form', async () => {
        const save = deferred()
        const view = await openThenCancelDuringSave(save)
        save.resolve({ ok: false, reason: 'source-unavailable' })
        await later(40)
        expect(titleOf(view)).toBe('Dentist')
        expect(view.queryByTestId('calendar-form-error')).toBeNull()
      })

      it('a New form: a save started from one New form does not close the next', async () => {
        const save = deferred()
        withDentist({ 'calendars-edit.createEvent': () => save.promise })
        const view = mount()
        await view.findByLabelText(/^Meeting,/)
        fireEvent.click(await view.findByLabelText(NEW_EVENT))
        fireEvent.change(await view.findByTestId('calendar-form-title'), { target: { value: 'First' } })
        fireEvent.click(view.getByTestId('calendar-form-save'))
        fireEvent.click(view.getByText('Cancel'))
        await waitFor(() => expect(noForm(view)).toBe(true))
        fireEvent.click(view.getByLabelText(NEW_EVENT))
        await waitFor(() => expect(titleOf(view)).toBe(''), { timeout: 3000 })
        save.resolve({ ok: true })
        await later(40)
        expect(titleOf(view)).toBe('')
      })
    })

    describe('a request made while the open form is being saved', () => {
      async function typedAndSaving(save: Deferred): Promise<ReturnType<typeof render>> {
        withDentist({ 'calendars-edit.updateEvent': () => save.promise })
        setHost({ confirmAnswer: false, launch: { target: 'event:e1' } })
        const view = mount()
        await waitFor(() => expect(titleOf(view)).toBe('Meeting'))
        fireEvent.change(view.getByTestId('calendar-form-title'), { target: { value: 'Meeting moved' } })
        fireEvent.click(view.getByTestId('calendar-form-save'))
        setHost({ launch: { target: 'event:101' } })
        await later(60)
        return view
      }

      it('does not ask to discard what is being written, and opens after the save went through', async () => {
        const save = deferred()
        const view = await typedAndSaving(save)
        expect(host.asked).toEqual([])
        expect(titleOf(view)).toBe('Meeting moved')
        save.resolve({ ok: true })
        await waitFor(() => expect(titleOf(view)).toBe('Dentist'), { timeout: 3000 })
        expect(host.asked).toEqual([])
      })

      it('after a failed save the form stays with its error and the discard question applies', async () => {
        const save = deferred()
        const view = await typedAndSaving(save)
        save.resolve({ ok: false, reason: 'source-unavailable' })
        await waitFor(() => expect(host.asked).toEqual(['Discard your changes?']))
        expect(titleOf(view)).toBe('Meeting moved')
        expect(view.getByTestId('calendar-form-error')).toBeTruthy()
      })

      it('is dropped when the person closes the form meanwhile, so a late save opens nothing', async () => {
        const save = deferred()
        const view = await typedAndSaving(save)
        fireEvent.click(view.getByText('Cancel'))
        await waitFor(() => expect(noForm(view)).toBe(true))
        save.resolve({ ok: true })
        await later(600)
        expect(noForm(view)).toBe(true)
      })
    })

    describe('a sheet right after another closed', () => {
      async function closeThenTap(os: 'ios' | 'web', tap: (view: ReturnType<typeof render>) => void): Promise<{ readonly view: ReturnType<typeof render>; readonly closedAt: number }> {
        platform.OS = os
        withDentist()
        const view = mount()
        fireEvent.click(await view.findByLabelText(/^Meeting,/))
        await waitFor(() => expect(titleOf(view)).toBe('Meeting'))
        fireEvent.click(view.getByText('Cancel'))
        const closedAt = Date.now()
        await waitFor(() => expect(noForm(view)).toBe(true))
        tap(view)
        return { view, closedAt }
      }

      it('native: an event waits out the dismissal of the close before it is presented', async () => {
        const { view, closedAt } = await closeThenTap('ios', (v) => fireEvent.click(v.getByLabelText(/^Dentist,/)))
        await later(120)
        expect(noForm(view)).toBe(true)
        await waitFor(() => expect(titleOf(view)).toBe('Dentist'), { timeout: 3000 })
        expect(Date.now() - closedAt).toBeGreaterThanOrEqual(430)
      })

      it('native: New waits the same way', async () => {
        const { view, closedAt } = await closeThenTap('ios', (v) => fireEvent.click(v.getByLabelText(NEW_EVENT)))
        await later(120)
        expect(noForm(view)).toBe(true)
        await waitFor(() => expect(titleOf(view)).toBe(''), { timeout: 3000 })
        expect(Date.now() - closedAt).toBeGreaterThanOrEqual(430)
      })

      it('web: there is no dismissal to wait for, it opens at once', async () => {
        const { view, closedAt } = await closeThenTap('web', (v) => fireEvent.click(v.getByLabelText(/^Dentist,/)))
        await waitFor(() => expect(titleOf(view)).toBe('Dentist'))
        expect(Date.now() - closedAt).toBeLessThan(400)
      })
    })

    describe('a tap made before the hub said who the session is', () => {
      it('is dropped when the person opens New instead, and never closes it', async () => {
        withDentist()
        setHost({ feature: 'pending' })
        const view = mount()
        fireEvent.click(await view.findByLabelText(/^Meeting,/))
        setHost({ feature: 'granted' })
        fireEvent.click(await view.findByLabelText(NEW_EVENT))
        await waitFor(() => expect(titleOf(view)).toBe(''))
        await later(60)
        expect(titleOf(view)).toBe('')
      })

      it('is dropped when the person changes month', async () => {
        withDentist()
        setHost({ feature: 'pending' })
        const view = mount()
        fireEvent.click(await view.findByLabelText(/^Meeting,/))
        fireEvent.click(view.getByTestId('calendar-next'))
        setHost({ feature: 'granted' })
        await later(60)
        expect(noForm(view)).toBe(true)
        expect(view.queryByTestId('calendar-detail-header')).toBeNull()
      })
    })

    describe('a session or calendars read that could not answer', () => {
      it('a tap opens the read-only detail that says it cannot check, never "not listed" and never silence', async () => {
        withDentist()
        setHost({ feature: 'unavailable' })
        const view = mount()
        fireEvent.click(await view.findByLabelText(/^Meeting,/))
        expect(await view.findByTestId('calendar-detail-header')).toBeTruthy()
        expect(view.getByText(/could not confirm what you may change/)).toBeTruthy()
        expect(view.queryByText(/calendar is not available/)).toBeNull()
        expect(view.queryByTestId('calendar-detail-delete')).toBeNull()
        expect(noForm(view)).toBe(true)
      })

      it('a landing target opens the same detail and logs it', async () => {
        withDentist()
        setHost({ feature: 'unavailable', launch: { target: 'event:101' } })
        const view = mount()
        const header = await view.findByTestId('calendar-detail-header')
        expect(header.textContent).toContain('Dentist')
        expect(host.warnings.some((line) => line.includes('could not be checked'))).toBe(true)
      })
    })
  })

  describe('the expanded month, to a screen reader', () => {
    it('a day names its events, and counts them when there are many', async () => {
      expandedPrefs()
      const other = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() === 15 ? 16 : 15)
      const many = ['A', 'B', 'C', 'D', 'E'].map((title, index) => ({ id: `m${index}`, calendarId: 'hub:family', title, startMs: other.getTime() + 3_600_000 * 8, endMs: other.getTime() + 3_600_000 * 9 }))
      useHub({ events: [meeting, ...many] })
      const view = mount()
      const cell = await view.findByTestId(todayId())
      await waitFor(() => expect(cell.getAttribute('aria-label')).toMatch(/, Meeting$/))
      const busy = await view.findByTestId(`calendar-day-${other.getTime()}`)
      await waitFor(() => expect(busy.getAttribute('aria-label')).toMatch(/, 5 events$/))
    })
  })

  describe('the form\'s write buttons', () => {
    it('Save and Delete are live while nothing is in flight, and both go off while the other write runs', async () => {
      const update = deferred()
      useHub({ extra: { 'calendars-edit.updateEvent': () => update.promise } })
      const view = mount()
      fireEvent.click(await view.findByLabelText(/^Meeting,/))
      await view.findByTestId('calendar-form-save')
      expect(disabled(view.getByTestId('calendar-form-save'))).toBe(false)
      expect(disabled(view.getByTestId('calendar-form-delete'))).toBe(false)
      fireEvent.click(view.getByTestId('calendar-form-save'))
      await waitFor(() => expect(disabled(view.getByTestId('calendar-form-delete'))).toBe(true))
      update.resolve({ ok: true })
    })
  })
})
