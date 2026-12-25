// @vitest-environment jsdom
/**
 * The landing target of an app link: applied once per params object, judged by what the hub answered. An event that is
 * not on screen is looked up over the days ahead, and one that is not there either is told, never invented.
 */
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnswerState } from '../calendar-answers.js'
import type { CalendarEvent } from '../calendar-types.js'
import type { EventWindow, HubRead } from '../use-calendar-data.js'
import { useLandingTarget, type LandingApplied } from '../use-landing-target.js'

type Lookup = Pick<HubRead<readonly CalendarEvent[]>, 'data' | 'isError'>

const launch = vi.hoisted((): { params: Record<string, string> } => ({ params: {} }))
const warn = vi.hoisted(() => vi.fn())
const lookup = vi.hoisted((): { answer: { data: unknown; isError: boolean }; windows: unknown[] } => ({ answer: { data: undefined, isError: false }, windows: [] }))
vi.mock('@dominevo/viewer-kit', () => ({ useKitLaunchParams: () => launch.params, logger: { warn } }))
vi.mock('../use-calendar-data.js', () => ({
  useCalendarEventLookup: (window: EventWindow | null): Lookup & { paused: boolean; refetch: () => void } => {
    lookup.windows.push(window)
    return { data: window === null ? undefined : (lookup.answer.data as readonly CalendarEvent[] | undefined), isError: window !== null && lookup.answer.isError, paused: false, refetch: () => undefined }
  },
}))

const TODAY = new Date(2026, 2, 1).getTime()
const EVENT: CalendarEvent = { id: 'e1', calendarId: 'c1', title: 'Meeting', startMs: 1_700_000_000_000, endMs: 1_700_003_600_000 }
const AHEAD: CalendarEvent = { id: 'e9', calendarId: 'c1', title: 'Ahead', startMs: TODAY + 40 * 86_400_000, endMs: TODAY + 40 * 86_400_000 + 3_600_000 }

interface Props {
  events: readonly CalendarEvent[] | undefined
  answers: AnswerState
}
const SHOWN: Props = { events: [], answers: 'answered' }

function setup(target: string | undefined, props: Props = SHOWN, applied?: LandingApplied) {
  launch.params = target === undefined ? {} : { target }
  const onDay = vi.fn()
  const onEvent = vi.fn()
  const onMissing = vi.fn()
  const hook = renderHook((p: Props) => useLandingTarget({ ...p, todayMs: TODAY, onDay, onEvent, onMissing, applied }), { initialProps: props })
  return { onDay, onEvent, onMissing, ...hook }
}
const asked = (): readonly unknown[] => lookup.windows.filter((window) => window !== null)

describe('useLandingTarget', () => {
  beforeEach(() => {
    warn.mockClear()
    lookup.answer = { data: undefined, isError: false }
    lookup.windows = []
  })

  it('goes to a day once, however often it renders with the same launch params', () => {
    const { onDay, rerender } = setup('day:2026-03-05')
    rerender({ events: [], answers: 'answered' })
    rerender({ events: [EVENT], answers: 'answered' })
    expect(onDay).toHaveBeenCalledTimes(1)
    expect(onDay).toHaveBeenCalledWith(new Date(2026, 2, 5).getTime())
  })

  it('goes again for a new params object', () => {
    const { onDay, rerender } = setup('day:2026-03-05')
    launch.params = { target: 'day:2026-03-05' }
    rerender(SHOWN)
    expect(onDay).toHaveBeenCalledTimes(2)
  })

  it('an event waits for the events and for the hub answer, then opens it, once', () => {
    const { onEvent, rerender } = setup('event:e1', { events: undefined, answers: 'pending' })
    rerender({ events: [EVENT], answers: 'pending' })
    expect(onEvent).not.toHaveBeenCalled()
    rerender({ events: [EVENT], answers: 'answered' })
    expect(onEvent).toHaveBeenCalledWith(EVENT)
    rerender({ events: [EVENT], answers: 'answered' })
    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(asked()).toEqual([])
  })

  it('an event that is not on screen is looked up over the days ahead, from today, and opened from there', () => {
    const { onEvent, onMissing, rerender } = setup('event:e9')
    expect(onEvent).not.toHaveBeenCalled()
    expect(onMissing).not.toHaveBeenCalled()
    const window = asked()[0] as EventWindow
    expect(window.startMs).toBeLessThanOrEqual(TODAY)
    // The Agenda's first window: 59 days, the most one read may ask across a clock change.
    expect(window.endMs).toBeGreaterThanOrEqual(TODAY + 59 * 86_400_000)
    expect(window.endMs - window.startMs).toBeLessThanOrEqual(62 * 86_400_000)
    lookup.answer = { data: [AHEAD], isError: false }
    rerender(SHOWN)
    expect(onEvent).toHaveBeenCalledWith(AHEAD)
    rerender(SHOWN)
    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(onMissing).not.toHaveBeenCalled()
  })

  it('an event that is not in the days ahead either is told once, logged, and never invented', () => {
    const { onEvent, onMissing, rerender } = setup('event:other')
    lookup.answer = { data: [AHEAD], isError: false }
    rerender(SHOWN)
    rerender(SHOWN)
    expect(onEvent).not.toHaveBeenCalled()
    expect(onMissing).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('is told as well when the days ahead could not be read', () => {
    const { onEvent, onMissing, rerender } = setup('event:other')
    lookup.answer = { data: undefined, isError: true }
    rerender(SHOWN)
    expect(onEvent).not.toHaveBeenCalled()
    expect(onMissing).toHaveBeenCalledTimes(1)
  })

  it('reads nothing for a target it can answer, or for none', () => {
    setup('day:2026-03-05')
    setup(undefined)
    setup('event:e1', { events: [EVENT], answers: 'answered' })
    expect(asked()).toEqual([])
  })

  it('a mark kept by the caller stops a second screen from applying the same launch', () => {
    const applied: LandingApplied = { current: null }
    const first = setup('day:2026-03-05', SHOWN, applied)
    expect(first.onDay).toHaveBeenCalledTimes(1)
    const onDay = vi.fn()
    renderHook(() => useLandingTarget({ ...SHOWN, todayMs: TODAY, onDay, onEvent: vi.fn(), onMissing: vi.fn(), applied }))
    expect(onDay).not.toHaveBeenCalled()
  })

  it('an unreadable target is logged and ignored', () => {
    const { onDay, onEvent, onMissing } = setup('day:2026-02-30')
    expect(onDay).not.toHaveBeenCalled()
    expect(onEvent).not.toHaveBeenCalled()
    expect(onMissing).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('no target does nothing', () => {
    const { onDay, onEvent } = setup(undefined)
    expect(onDay).not.toHaveBeenCalled()
    expect(onEvent).not.toHaveBeenCalled()
  })
})
