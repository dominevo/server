/** The widgets that are of no device: the time, a note and the agenda. */
import type { CalendarEvent } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { render } from '../../__fixtures__/in-host'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { AgendaWidget } from '../AgendaWidget'
import { ClockWidget } from '../ClockWidget'
import { NoteWidget } from '../NoteWidget'

const hub = vi.hoisted(() => ({ events: vi.fn(), calendars: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const client = {
    calendarsRead: { listEvents: { query: hub.events }, listCalendars: { query: hub.calendars } },
  }
  return {
    ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
    useTrpcClient: () => client,
  }
})
vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }))

// 17:04:30 in UTC.
const NOW = Date.UTC(2026, 9, 9, 17, 4, 30)

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the clock', () => {
  const draw = (config: Record<string, unknown>) =>
    render(<ClockWidget widget={widget('clock001', 'clock', [], config)} />).container
  beforeEach(() => vi.useFakeTimers({ now: NOW }))

  it('tells the time, the day and the date of its zone', () => {
    expect(draw({ timeZone: 'Asia/Tokyo' }).textContent).toMatch(/^02:04\sAMSaturdayOctober 10$/)
  })
  it('moves with the minute', () => {
    const drawn = draw({ timeZone: 'UTC' })
    expect(drawn.textContent).toContain('05:04')
    act(() => vi.advanceTimersByTime(30_000))
    expect(drawn.textContent).toContain('05:05')
    act(() => vi.advanceTimersByTime(60_000))
    expect(drawn.textContent).toContain('05:06')
  })
  it('falls back on the time of the screen for a zone nobody knows', () => {
    const own = draw({}).textContent
    cleanup()
    expect(draw({ timeZone: 'Moon/Crater' }).textContent).toBe(own)
  })
  it('says its name only when it was given one', () => {
    expect(draw({ title: 'Tokyo' }).textContent).toContain('Tokyo')
  })
})

describe('the note', () => {
  it('shows the text as it was written, markup included', () => {
    const { container } = render(
      <NoteWidget widget={widget('note0001', 'note', [], { text: 'Keys\n<b>left</b>' })} />,
    )
    expect(container.textContent).toBe('Keys\n<b>left</b>')
  })
  it('says that nothing is written', () => {
    render(<NoteWidget widget={widget('note0001', 'note', [], { text: '  ' })} />)
    expect(screen.getByText('Nothing written yet')).toBeTruthy()
  })
})

describe('the agenda', () => {
  const HOUR = 3_600_000
  const dinner = (): CalendarEvent => {
    const startMs = Date.now() + HOUR
    return { id: 'e1', calendarId: 'home', title: 'Dinner', startMs, endMs: startMs + HOUR }
  }
  const client = () => new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } })
  const draw = (config: Record<string, unknown> = {}, queries = client(), over: object = {}) =>
    render(
      <QueryClientProvider client={queries}>
        <AgendaWidget widget={{ ...widget('agenda01', 'agenda', [], config), ...over }} />
      </QueryClientProvider>,
    )
  const refused = (code: string) => Object.assign(new Error(code), { data: { code } })
  beforeEach(() => {
    hub.events.mockReset().mockResolvedValue([dinner()])
    hub.calendars.mockReset().mockResolvedValue([{ id: 'home', name: 'Home' }])
  })

  it('lists the events with the name of their calendar', async () => {
    draw()
    expect(await screen.findByText('Dinner')).toBeTruthy()
    expect(await screen.findByText('Home')).toBeTruthy()
    expect(hub.events.mock.lastCall?.[0]).not.toHaveProperty('calendarIds')
  })
  it('asks only for the calendars that were chosen', async () => {
    draw({ calendarIds: ['home'] })
    await screen.findByText('Dinner')
    expect(hub.events.mock.lastCall?.[0]).toMatchObject({ calendarIds: ['home'] })
  })
  it('says there is nothing only when the hub answered so', async () => {
    let answer: (events: CalendarEvent[]) => void = () => undefined
    hub.events.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    draw()
    expect(screen.queryByText(/Nothing in the next/)).toBeNull()
    act(() => answer([]))
    expect(await screen.findByText('Nothing in the next two weeks')).toBeTruthy()
  })
  it('names a calendar the hub cannot read instead of calling it empty', async () => {
    hub.events.mockResolvedValue([])
    hub.calendars.mockResolvedValue([
      { id: 'home', name: 'Home' },
      { id: 'work', name: 'Work', readBlocked: { reason: 'unavailable' } },
    ])
    draw()
    expect(await screen.findByText('Not read: Work')).toBeTruthy()
    expect(screen.queryByText(/Nothing in the next/)).toBeNull()
  })
  it('does not call it empty before the calendars are read, nor when they are not', async () => {
    hub.events.mockResolvedValue([])
    let answer: (calendars: object[]) => void = () => undefined
    hub.calendars.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    draw()
    await waitFor(() => expect(hub.events).toHaveBeenCalled())
    await act(() => Promise.resolve())
    expect(screen.queryByText(/Nothing in the next/)).toBeNull()
    act(() => answer([{ id: 'home', name: 'Home' }]))
    expect(await screen.findByText('Nothing in the next two weeks')).toBeTruthy()
    cleanup()

    hub.calendars.mockRejectedValue(refused('INTERNAL_SERVER_ERROR'))
    draw()
    const again = await screen.findByRole('button', { name: 'Calendars not read, try again' })
    expect(screen.queryByText(/Nothing in the next/)).toBeNull()
    hub.calendars.mockResolvedValue([{ id: 'home', name: 'Home' }])
    act(() => again.click())
    expect(await screen.findByText('Nothing in the next two weeks')).toBeTruthy()
  })
  it('says that every calendar it was given is gone, not when one is left', async () => {
    hub.events.mockResolvedValue([])
    draw({ calendarIds: ['old', 'older'] })
    expect(await screen.findByText('The calendars chosen here no longer exist')).toBeTruthy()
    cleanup()
    draw({ calendarIds: ['old', 'home'] })
    expect(await screen.findByText('Nothing in the next two weeks')).toBeTruthy()
  })
  it('reads again every five minutes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    draw()
    await screen.findByText('Dinner')
    const before = hub.events.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000 + 1000))
    expect(hub.events.mock.calls.length).toBeGreaterThan(before)
  })
  it('hides its name but still reads it out', async () => {
    draw()
    expect(await screen.findByText('Agenda')).toBeTruthy()
    cleanup()
    draw({}, client(), { look: { title: 'hidden' } })
    await screen.findByText('Dinner')
    expect(screen.queryByText('Agenda')).toBeNull()
    expect(screen.getByRole('region', { name: 'Agenda' })).toBeTruthy()
  })
  it('is not available to who may not read calendars', async () => {
    hub.events.mockRejectedValue(refused('FORBIDDEN'))
    draw()
    expect(await screen.findByText('Not available')).toBeTruthy()
  })
  it('takes away what it had read when the right is taken away', async () => {
    const queries = client()
    draw({}, queries)
    await screen.findByText('Dinner')
    hub.events.mockRejectedValue(refused('FORBIDDEN'))
    await act(() => queries.refetchQueries())
    await waitFor(() => expect(screen.queryByText('Dinner')).toBeNull())
  })
  it('offers to read again after a failure, and keeps what it had', async () => {
    hub.events.mockRejectedValue(refused('INTERNAL_SERVER_ERROR'))
    const queries = client()
    draw({}, queries)
    const again = await screen.findByRole('button', { name: 'Not read, try again' })
    hub.events.mockResolvedValue([dinner()])
    act(() => again.click())
    expect(await screen.findByText('Dinner')).toBeTruthy()
    hub.events.mockRejectedValue(refused('INTERNAL_SERVER_ERROR'))
    await act(() => queries.refetchQueries())
    expect(screen.getByText('Dinner')).toBeTruthy()
  })
})
