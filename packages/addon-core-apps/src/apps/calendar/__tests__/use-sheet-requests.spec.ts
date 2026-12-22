// @vitest-environment jsdom
/**
 * The Calendar's single top-level sheet and its hand-over (planning#1474). Two native modals presented in one
 * render leave an invisible one swallowing touches on iOS, so a request closes what is open, waits out the dismissal
 * (`remainingDismissMs`) and only then presents. These specs fail when that wait is removed.
 */
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnswerState } from '../calendar-answers.js'
import { newEventState } from '../calendar-form-model.js'
import { sheetForDay, sheetForNew, type CalendarSheet } from '../calendar-sheet-state.js'
import type { CalendarEvent } from '../calendar-types.js'
import { useSheetRequests } from '../use-sheet-requests.js'

const platform = vi.hoisted(() => ({ OS: 'ios' }))
const DISMISS_MS = 450

vi.mock('react-native', () => ({ Platform: platform }))
vi.mock('@dominevo/viewer-kit', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../kit-parts.js', () => ({
  remainingDismissMs: (closedAtMs: number | null, nowMs: number): number =>
    closedAtMs === null ? 0 : Math.max(0, DISMISS_MS - (nowMs - closedAtMs)),
  waitMs: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
}))

const EVENT: CalendarEvent = { id: 'e1', calendarId: 'c1', title: 'Meeting', startMs: 1_000, endMs: 2_000 }
const NEW_FORM = sheetForNew(newEventState(0, 0, 'c1'))

interface Setup {
  readonly answers: AnswerState
  readonly confirmDiscard: () => Promise<boolean>
}

function setup(overrides: Partial<Setup> = {}) {
  const deps = {
    answers: overrides.answers ?? ('answered' as AnswerState),
    sheetForEvent: (event: CalendarEvent): CalendarSheet => ({ kind: 'detail', event }),
    confirmDiscard: overrides.confirmDiscard ?? (() => Promise.resolve(true)),
  }
  return renderHook((props: typeof deps) => useSheetRequests(props), { initialProps: deps })
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe('useSheetRequests hand-over', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    platform.OS = 'ios'
  })
  afterEach(() => vi.useRealTimers())

  it('opens at once when nothing is open', async () => {
    const { result } = setup()
    act(() => result.current.requestSheet(sheetForDay(5)))
    await advance(0)
    expect(result.current.sheet.kind).toBe('day')
  })

  it('on native, closes the open sheet and presents the next only after the dismissal settled', async () => {
    const { result } = setup()
    act(() => result.current.show(sheetForDay(5)))
    act(() => result.current.requestSheet(NEW_FORM))
    await advance(0)
    expect(result.current.sheet.kind).toBe('closed')
    await advance(DISMISS_MS - 50)
    expect(result.current.sheet.kind).toBe('closed')
    await advance(100)
    expect(result.current.sheet.kind).toBe('form')
  })

  it('on the web, there is no dismissal to wait out', async () => {
    platform.OS = 'web'
    const { result } = setup()
    act(() => result.current.show(sheetForDay(5)))
    act(() => result.current.requestSheet(NEW_FORM))
    await advance(0)
    expect(result.current.sheet.kind).toBe('form')
  })

  it('waits out a recent close even when nothing is open now', async () => {
    const { result } = setup()
    act(() => result.current.show(sheetForDay(5)))
    act(() => result.current.dismiss())
    act(() => result.current.requestSheet(NEW_FORM))
    await advance(DISMISS_MS - 50)
    expect(result.current.sheet.kind).toBe('closed')
    await advance(100)
    expect(result.current.sheet.kind).toBe('form')
  })

  it('a newer request supersedes one still waiting', async () => {
    const { result } = setup()
    act(() => result.current.show(sheetForDay(5)))
    act(() => result.current.requestSheet(NEW_FORM))
    await advance(100)
    act(() => result.current.requestSheet(sheetForDay(9)))
    await advance(DISMISS_MS + 100)
    expect(result.current.sheet).toEqual(sheetForDay(9))
  })

  it('keeps a dirty form open when the person keeps editing', async () => {
    const confirmDiscard = vi.fn(() => Promise.resolve(false))
    const { result } = setup({ confirmDiscard })
    act(() => result.current.show(NEW_FORM))
    act(() => result.current.onFormDirtyChange(true))
    act(() => result.current.requestSheet(sheetForDay(5)))
    await advance(DISMISS_MS + 100)
    expect(confirmDiscard).toHaveBeenCalledTimes(1)
    expect(result.current.sheet.kind).toBe('form')
  })

  it('discards a dirty form only after the person agreed, then waits out its dismissal', async () => {
    const { result } = setup()
    act(() => result.current.show(NEW_FORM))
    act(() => result.current.onFormDirtyChange(true))
    act(() => result.current.requestSheet(sheetForDay(5)))
    await advance(DISMISS_MS - 50)
    expect(result.current.sheet.kind).not.toBe('day')
    await advance(DISMISS_MS * 2)
    expect(result.current.sheet.kind).toBe('day')
  })

  it('an event requested before the hub answered opens when it answers, judged by the answer', async () => {
    const { result, rerender } = setup({ answers: 'pending' })
    act(() => result.current.requestEvent(EVENT))
    await advance(DISMISS_MS + 100)
    expect(result.current.sheet.kind).toBe('closed')
    rerender({
      answers: 'answered',
      sheetForEvent: (event) => ({ kind: 'detail', event }),
      confirmDiscard: () => Promise.resolve(true),
    })
    await advance(0)
    expect(result.current.sheet).toEqual({ kind: 'detail', event: EVENT })
  })

  it('a request waits for the write in flight on the open sheet and then closes it', async () => {
    const { result } = setup()
    act(() => result.current.show(NEW_FORM))
    let finish: () => void = () => undefined
    const write = new Promise<void>((resolve) => {
      finish = resolve
    })
    act(() => {
      void result.current.track(write)
    })
    act(() => result.current.requestSheet(sheetForDay(5)))
    await advance(DISMISS_MS + 100)
    expect(result.current.sheet.kind).toBe('form')
    finish()
    await advance(DISMISS_MS + 100)
    expect(result.current.sheet.kind).toBe('day')
  })

  it('a write answered for a sheet that is gone is not current', () => {
    const { result } = setup()
    act(() => result.current.show(NEW_FORM))
    const started = result.current.instance()
    act(() => result.current.show(sheetForDay(1)))
    expect(result.current.isCurrent(started)).toBe(false)
  })
})
