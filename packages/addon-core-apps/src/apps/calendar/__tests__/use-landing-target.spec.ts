// @vitest-environment jsdom
/** The landing target of an app link: applied once per params object, judged by what the hub answered. */
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnswerState } from '../calendar-answers.js'
import type { CalendarEvent } from '../calendar-types.js'
import { useLandingTarget } from '../use-landing-target.js'

const launch = vi.hoisted((): { params: Record<string, string> } => ({ params: {} }))
const warn = vi.hoisted(() => vi.fn())
vi.mock('@dominevo/viewer-kit', () => ({ useKitLaunchParams: () => launch.params, logger: { warn } }))

const EVENT: CalendarEvent = { id: 'e1', calendarId: 'c1', title: 'Meeting', startMs: 1_700_000_000_000, endMs: 1_700_003_600_000 }

interface Props {
  events: readonly CalendarEvent[] | undefined
  answers: AnswerState
}

function setup(target: string | undefined, props: Props = { events: [], answers: 'answered' }) {
  launch.params = target === undefined ? {} : { target }
  const goTo = vi.fn()
  const requestEvent = vi.fn()
  const hook = renderHook((p: Props) => useLandingTarget({ ...p, goTo, requestEvent }), { initialProps: props })
  return { goTo, requestEvent, ...hook }
}

describe('useLandingTarget', () => {
  beforeEach(() => warn.mockClear())

  it('goes to a day once, however often it renders with the same launch params', () => {
    const { goTo, rerender } = setup('day:2026-03-05')
    rerender({ events: [], answers: 'answered' })
    rerender({ events: [EVENT], answers: 'answered' })
    expect(goTo).toHaveBeenCalledTimes(1)
  })

  it('goes again for a new params object', () => {
    const { goTo, rerender } = setup('day:2026-03-05')
    launch.params = { target: 'day:2026-03-05' }
    rerender({ events: [], answers: 'answered' })
    expect(goTo).toHaveBeenCalledTimes(2)
  })

  it('an event waits for the events and for the hub answer, then opens it', () => {
    const { goTo, requestEvent, rerender } = setup('event:e1', { events: undefined, answers: 'pending' })
    expect(requestEvent).not.toHaveBeenCalled()
    rerender({ events: [EVENT], answers: 'pending' })
    expect(requestEvent).not.toHaveBeenCalled()
    rerender({ events: [EVENT], answers: 'answered' })
    expect(goTo).toHaveBeenCalledTimes(1)
    expect(requestEvent).toHaveBeenCalledWith(EVENT)
    rerender({ events: [EVENT], answers: 'answered' })
    expect(requestEvent).toHaveBeenCalledTimes(1)
  })

  it('an event outside the loaded window is logged and never invented', () => {
    const { goTo, requestEvent } = setup('event:other')
    expect(requestEvent).not.toHaveBeenCalled()
    expect(goTo).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
  })

  it('an unreadable target is logged and ignored', () => {
    const { goTo, requestEvent } = setup('day:2026-02-30')
    expect(goTo).not.toHaveBeenCalled()
    expect(requestEvent).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('no target does nothing', () => {
    const { goTo, requestEvent } = setup(undefined)
    expect(goTo).not.toHaveBeenCalled()
    expect(requestEvent).not.toHaveBeenCalled()
  })
})
